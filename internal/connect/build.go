package connect

import (
	"context"
	"errors"
	"fmt"
	"net"
	"net/url"
	"reflect"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/dboudreau00/greenroom/internal/config"
	"github.com/dboudreau00/greenroom/internal/desktop"
	"github.com/dboudreau00/greenroom/internal/probe"
	"github.com/dboudreau00/greenroom/internal/registry"
	"github.com/dboudreau00/greenroom/internal/seeds"
	"github.com/dboudreau00/greenroom/internal/sqlrun"
	"github.com/dboudreau00/greenroom/internal/targets/docker"
	"github.com/dboudreau00/greenroom/internal/templates"
)

// Options say what the caller may use.
type Options struct {
	// Local allows what belongs to the person at this machine: saved
	// connections, key files and engines that were not discovered.
	Local bool
	// AllowChanges adds heal actions and reset strategies. Without it the
	// environment is only watched.
	AllowChanges bool
}

// Draft is an environment being put together.
type Draft struct {
	Env     *config.Environment
	Secrets map[string]string
	Notes   []string
	// Added are the names of the dependencies the items became.
	Added []string

	opt       Options
	names     map[string]bool
	databases map[string]string
}

const maxItems = 40

// ErrNothing is returned when there is nothing to connect.
var ErrNothing = errors.New("nothing to connect: paste an address or pick something")

// Build resolves items on top of env, which may already have dependencies.
func Build(ctx context.Context, env *config.Environment, items []Item, opt Options) (*Draft, error) {
	if len(items) == 0 {
		return nil, ErrNothing
	}
	if len(items) > maxItems {
		return nil, fmt.Errorf("%d things at once is too many (limit %d)", len(items), maxItems)
	}
	d := &Draft{Env: env, Secrets: map[string]string{}, opt: opt, names: map[string]bool{}, databases: map[string]string{}}
	targetsBefore := map[string]bool{}
	for name := range env.Targets {
		targetsBefore[name] = true
	}
	if env.Targets == nil {
		env.Targets = map[string]config.Target{}
	}
	for _, dep := range env.Dependencies {
		d.names[dep.Name] = true
	}
	before := len(env.Dependencies)
	for i, it := range items {
		if err := d.add(ctx, it); err != nil {
			if len(items) > 1 {
				err = fmt.Errorf("item %d: %w", i+1, err)
			}
			return nil, err
		}
		d.dropConnected(before)
		before = len(d.Env.Dependencies)
	}
	if len(d.Added) == 0 {
		return nil, errors.New("already connected: " + strings.Join(d.Notes, "; "))
	}
	used := map[string]bool{}
	for _, dep := range d.Env.Dependencies {
		used[dep.Target] = true
		if dep.Via != nil {
			used[dep.Via.Target] = true
		}
	}
	for name := range env.Targets {
		if !targetsBefore[name] && !used[name] {
			delete(env.Targets, name)
		}
	}
	return d, nil
}

var dsnPasswordRe = regexp.MustCompile(`:[^@/]*@`)

// sameThing is equal for two dependencies that watch the same thing,
// whatever they are called.
func (d *Draft) sameThing(dep config.Dependency) string {
	where := func(name string) string {
		t := d.Env.Targets[name]
		if t.Host == "${DOCKER_HOST}" {
			t.Host = ""
		}
		return strings.Join([]string{t.Kind, t.Host, t.Context, t.Region, t.Profile, t.User, strconv.Itoa(t.Port)}, ",")
	}
	dsn, _, _ := strings.Cut(dsnPasswordRe.ReplaceAllString(dep.DSN, "@"), "?")
	key := []string{dep.Kind, dep.Address, dep.URL, dsn, dep.Container, dep.Resource, dep.Namespace, dep.InstanceID, strings.Join(dep.Command, " "), where(dep.Target)}
	if dep.Via != nil {
		key = append(key, dep.Via.Container, dep.Via.Pod, dep.Via.InstanceID, where(dep.Via.Target))
	}
	return strings.Join(key, "|")
}

// dropConnected takes back the dependencies added since index from that an
// earlier dependency already covers.
func (d *Draft) dropConnected(from int) {
	have := map[string]string{}
	for _, dep := range d.Env.Dependencies[:from] {
		have[d.sameThing(dep)] = dep.Name
	}
	kept := d.Env.Dependencies[:from:from]
	for _, dep := range d.Env.Dependencies[from:] {
		other, dup := have[d.sameThing(dep)]
		if !dup {
			kept = append(kept, dep)
			continue
		}
		d.note("%s is already connected as %s", firstNonEmpty(dep.Title, dep.Name), other)
		delete(d.names, dep.Name)
		delete(d.Secrets, secretName(dep.Name))
		delete(d.databases, dep.Name)
		d.Added = slices.DeleteFunc(d.Added, func(n string) bool { return n == dep.Name })
	}
	d.Env.Dependencies = kept
}

// NameTemplates gives each database that was made resettable a snapshot
// name of its own, so two environments on one database keep theirs apart.
func (d *Draft) NameTemplates(env string) {
	suffix := "_" + strings.NewReplacer("-", "_", ".", "_").Replace(env) + "_golden"
	for i := range d.Env.Dependencies {
		dep := &d.Env.Dependencies[i]
		db, ok := d.databases[dep.Name]
		if !ok || dep.Reset == nil || dep.Reset.Template != "" {
			continue
		}
		if room := 59 - len(suffix); room < 1 {
			continue
		} else if len(db) > room {
			db = db[:room]
		}
		dep.Reset.Template, dep.Snapshot.Template = db+suffix, db+suffix
	}
}

func (d *Draft) add(ctx context.Context, it Item) error {
	switch it.Kind {
	case ItemAddress, "":
		a, err := parseAddress(it.Address)
		if err != nil {
			return err
		}
		if it.Password != "" && a.sql.Password == "" {
			a.sql.Password = it.Password
		}
		return d.address(ctx, a, "")
	case ItemSaved:
		return d.saved(ctx, it)
	case ItemContainer, ItemProject:
		return d.docker(ctx, it)
	case ItemKubernetes:
		return d.kubernetes(ctx, it)
	case ItemEC2:
		return d.ec2(it)
	}
	return fmt.Errorf("unknown kind of connection %q", it.Kind)
}

var slugRe = regexp.MustCompile(`[^a-z0-9]+`)

// Slug makes a valid environment or dependency name.
func Slug(s string) string {
	s = strings.Trim(slugRe.ReplaceAllString(strings.ToLower(s), "-"), "-")
	if len(s) > 50 {
		s = strings.Trim(s[:50], "-")
	}
	return s
}

func unique(base string, taken func(string) bool) string {
	if base == "" {
		base = "connection"
	}
	name := base
	for i := 2; taken(name); i++ {
		name = base + "-" + strconv.Itoa(i)
	}
	return name
}

// dep adds a dependency under a free name.
func (d *Draft) dep(base string, dep config.Dependency) *config.Dependency {
	dep.Name = unique(Slug(base), func(n string) bool { return d.names[n] })
	d.names[dep.Name] = true
	d.Added = append(d.Added, dep.Name)
	d.Env.Dependencies = append(d.Env.Dependencies, dep)
	return &d.Env.Dependencies[len(d.Env.Dependencies)-1]
}

// target reuses an identical target or adds one.
func (d *Draft) target(base string, t config.Target) string {
	for name, have := range d.Env.Targets {
		if reflect.DeepEqual(have, t) {
			return name
		}
	}
	name := unique(Slug(base), func(n string) bool { _, ok := d.Env.Targets[n]; return ok })
	d.Env.Targets[name] = t
	return name
}

func (d *Draft) note(format string, a ...any) {
	d.Notes = append(d.Notes, fmt.Sprintf(format, a...))
}

// checkHost refuses link-local and cloud metadata hosts, by name and by
// what the name resolves to.
func checkHost(ctx context.Context, host string) error {
	// As a URL, so that 2852039166 is read as the address it is.
	bad := templates.IsMetadataHost("http://" + net.JoinHostPort(host, "80") + "/")
	if !bad && net.ParseIP(host) == nil {
		ctx, cancel := context.WithTimeout(ctx, 3*time.Second)
		defer cancel()
		ips, _ := net.DefaultResolver.LookupHost(ctx, host)
		for _, ip := range ips {
			bad = bad || templates.IsMetadataHost(ip)
		}
	}
	if bad {
		return errors.New("link-local and cloud metadata addresses can not be connected")
	}
	return nil
}

func (d *Draft) address(ctx context.Context, a address, name string) error {
	if err := checkHost(ctx, a.host); err != nil {
		return err
	}
	hostPort := net.JoinHostPort(a.host, strconv.Itoa(a.port))
	switch a.kind {
	case config.KindPostgres, config.KindMySQL:
		d.sql(a, name)
	case config.KindHTTP:
		u, _ := url.Parse(a.url)
		if name == "" {
			name = "web"
			if host := siteName(a.host); host != "" {
				name = host
			}
		}
		dep := d.dep(name, config.Dependency{Title: u.Host, Kind: config.KindHTTP, URL: a.url, Critical: true})
		d.expectSignIn(ctx, dep)
		dep.URL = strings.ReplaceAll(a.url, "$", "$$")
		if u.Scheme == "https" {
			d.dep(dep.Name+"-cert", config.Dependency{Title: u.Host + " certificate", Kind: config.KindTLS, Address: hostPort})
		}
	case config.KindTCP:
		if name == "" {
			name = firstNonEmpty(portName(a.port), "port-"+strconv.Itoa(a.port))
		}
		d.dep(name, config.Dependency{Title: hostPort, Kind: config.KindTCP, Address: hostPort, Critical: true})
		if db := map[int]string{5432: "postgres", 3306: "mysql"}[a.port]; db != "" {
			d.note("%s is checked as an open port only; paste a %s:// connection string to check the database itself", hostPort, db)
		}
	case config.TargetSSH:
		if a.identity != "" && !d.opt.Local {
			return errors.New("a key file can only be named on the machine Greenroom runs on")
		}
		base := firstNonEmpty(name, siteName(a.host), "ssh")
		tgt := d.target(base, config.Target{Kind: config.TargetSSH, Host: a.host, User: a.user, Port: a.port, IdentityFile: a.identity})
		d.dep(base, config.Dependency{Title: "SSH to " + a.host, Kind: config.KindCommand, Target: tgt, Command: []string{"echo", "connected"}, Critical: true})
	}
	return nil
}

// siteName is the telling part of a host name: "shop" for
// shop.example.com, nothing for an address.
func siteName(host string) string {
	if net.ParseIP(host) != nil {
		return ""
	}
	return Slug(strings.Split(strings.TrimPrefix(host, "www."), ".")[0])
}

func portName(port int) string {
	return map[int]string{5432: "postgres", 3306: "mysql", 6379: "redis", 27017: "mongodb", 443: "https", 80: "http"}[port]
}

// serverDatabases can not be dropped and cloned back, being the ones a
// server needs for itself.
func serverDatabase(name string) bool {
	return name == "" || name == "postgres" || name == "template0" || name == "template1"
}

func (d *Draft) sql(a address, name string) {
	base := firstNonEmpty(name, a.sql.Database, a.kind)
	dep := d.dep(base, config.Dependency{Title: titleOf(a.sql.Database, a.kind), Kind: a.kind, Critical: true})
	u := url.URL{Scheme: a.kind, Host: net.JoinHostPort(a.sql.Host, strconv.Itoa(a.sql.Port)), Path: "/" + a.sql.Database}
	if a.tls != "" {
		param := "sslmode"
		if a.kind == config.KindMySQL {
			param = "tls"
		}
		u.RawQuery = url.Values{param: {a.tls}}.Encode()
	}
	// The address is put together from its parts: the password placeholder
	// goes in as text, since url.URL would escape it, and everything else
	// that could read as a placeholder is doubled.
	who := ""
	if a.sql.User != "" {
		who = url.User(a.sql.User).String()
	}
	who = strings.ReplaceAll(who, "$", "$$")
	if a.sql.Password != "" {
		key := secretName(dep.Name)
		who += ":${" + key + "}"
		d.Secrets[key] = strings.TrimPrefix(url.UserPassword("", a.sql.Password).String(), ":")
	}
	if who != "" {
		who += "@"
	}
	dep.DSN = a.kind + "://" + who + strings.ReplaceAll(strings.TrimPrefix(u.String(), a.kind+"://"), "$", "$$")
	d.resettable(dep, a.sql.Database)
}

func secretName(dep string) string {
	s := strings.ToUpper(strings.NewReplacer("-", "_", ".", "_").Replace(dep)) + "_PASSWORD"
	if s[0] >= '0' && s[0] <= '9' {
		s = "DB_" + s
	}
	return s
}

func titleOf(db, kind string) string {
	name := map[string]string{config.KindPostgres: "Postgres", config.KindMySQL: "MySQL"}[kind]
	if db == "" {
		return name
	}
	return db + " (" + name + ")"
}

// resettable adds the snapshot and restore strategy where one exists that
// can not lose data: a Postgres database cloned from its own snapshot.
func (d *Draft) resettable(dep *config.Dependency, database string) {
	if !d.opt.AllowChanges {
		return
	}
	switch {
	case dep.Kind == config.KindMySQL:
		d.note("%s is watched only: MySQL has no snapshot to restore, so a reset needs a seed script of yours", dep.Name)
	case serverDatabase(database):
		d.note("%s is watched only: it is the server's own database, which can not be dropped and restored", dep.Name)
	default:
		dep.Snapshot = &config.Snapshot{Strategy: "template"}
		dep.Reset = &config.Reset{Strategy: "template"}
		d.databases[dep.Name] = database
	}
}

// expectSignIn makes a page behind a sign-in count as up.
func (d *Draft) expectSignIn(ctx context.Context, dep *config.Dependency) {
	probed := *dep
	probed.Timeout = config.Duration(5 * time.Second)
	r := d.prober().Probe(ctx, probed)
	if code, _ := r.Detail["status"].(int); code == 401 || code == 403 {
		dep.ExpectStatus = code
		d.note("%s answers %d without signing in, so that is the status the check expects", dep.URL, code)
	}
}

func (d *Draft) prober() *probe.Prober { return probe.New(d.Env, registry.New(d.Env)) }

func (d *Draft) saved(ctx context.Context, it Item) error {
	if !d.opt.Local {
		return errors.New("saved connections can only be used on the machine Greenroom runs on")
	}
	for _, s := range desktop.SavedConnections() {
		if s.ID != it.Saved {
			continue
		}
		if s.Tunnel {
			return fmt.Errorf("%s goes through an SSH tunnel inside %s; connect the SSH host and use a via block instead", s.Name, s.Tool)
		}
		a := address{kind: s.Kind, sql: sqlrun.Info{Host: s.Host, Port: s.Port, User: s.User, Database: s.Database, Password: it.Password}}
		a, err := a.checkSQL()
		if err != nil {
			return errors.New("the saved connection " + s.Name + " has a host Greenroom can not use")
		}
		name := s.Name
		if s.OwnPassword {
			// The password file has no names of its own.
			name = ""
		}
		return d.address(ctx, a, name)
	}
	return errors.New("that saved connection is no longer there")
}

func (d *Draft) heal(action string) *config.Heal {
	if !d.opt.AllowChanges {
		return nil
	}
	return &config.Heal{Action: action}
}

func (d *Draft) docker(ctx context.Context, it Item) error {
	if !d.opt.Local && !isKnownEngine(ctx, it.Engine) {
		return errors.New("unknown Docker engine")
	}
	cli, err := docker.New(docker.Options{Host: it.Engine})
	if err != nil {
		return err
	}
	defer cli.Close()
	list, err := cli.List(ctx)
	if err != nil {
		return err
	}
	var picked []docker.Listed
	running := 0
	for _, c := range list {
		if (it.Kind == ItemContainer && c.Name() == it.Container) || (it.Kind == ItemProject && it.Project != "" && c.Labels[projectLabel] == it.Project) {
			picked = append(picked, c)
			if c.State == "running" {
				running++
			}
		}
	}
	if len(picked) == 0 {
		return errors.New("no such container: " + firstNonEmpty(it.Container, it.Project))
	}
	tgt := d.target("docker", config.Target{Kind: config.TargetDocker, Host: it.Engine})
	for _, c := range picked {
		// A one-shot job of a running project has done its work.
		if len(picked) > 1 && running > 0 && c.State == "exited" && strings.HasPrefix(c.Status, "Exited (0)") {
			d.note("%s ran once and ended, so it is left out", c.Name())
			continue
		}
		if err := d.container(ctx, cli, tgt, it.Engine, c); err != nil {
			return err
		}
	}
	return nil
}

func (d *Draft) container(ctx context.Context, cli *docker.Client, tgt, engine string, c docker.Listed) error {
	service := c.Labels[serviceLabel]
	name := firstNonEmpty(service, c.Name())
	ct, err := cli.Inspect(ctx, c.Name())
	if err != nil {
		return err
	}
	image := firstNonEmpty(ct.ImageRef(), c.Image)
	if kind, tool := databaseImage(image); kind != "" {
		db := ct.Env("POSTGRES_DB")
		if kind == config.KindPostgres {
			db = firstNonEmpty(db, ct.Env("POSTGRES_USER"), "postgres")
			tool = ""
		} else {
			db = firstNonEmpty(ct.Env("MYSQL_DATABASE"), ct.Env("MARIADB_DATABASE"))
			if tool == "mysql" {
				tool = ""
			}
		}
		// The client inside the container signs in with the image's own
		// variables, so no password is asked for or stored.
		dep := d.dep(name, config.Dependency{Title: titleOf(db, kind), Kind: kind, Critical: true, Via: &config.Via{Target: tgt, Container: c.Name(), Tool: tool}})
		d.resettable(dep, db)
		dbName := dep.Name
		d.dep(dbName+"-container", config.Dependency{Title: c.Name() + " container", Kind: config.KindDocker, Target: tgt, Container: c.Name(), Heal: d.heal("start")})
		return nil
	}
	dep := d.dep(name, config.Dependency{Title: c.Name() + " container", Kind: config.KindDocker, Target: tgt, Container: c.Name(), Critical: true, Heal: d.heal("start")})
	depName := dep.Name
	if d.opt.AllowChanges {
		dep.Reset = &config.Reset{Strategy: "restart"}
	}
	if c.State != "running" {
		return nil
	}
	host := EngineHost(engine)
	seen := map[int]bool{}
	for _, p := range c.Ports {
		if p.Public == 0 || p.Type != "tcp" || seen[p.Public] || len(seen) >= 6 {
			continue
		}
		seen[p.Public] = true
		web := config.Dependency{Kind: config.KindHTTP, URL: "http://" + net.JoinHostPort(host, strconv.Itoa(p.Public)) + "/", Critical: true, Timeout: config.Duration(3 * time.Second)}
		r := d.prober().Probe(ctx, web)
		code, _ := r.Detail["status"].(int)
		if code == 0 || code >= 500 {
			continue
		}
		web.Timeout = 0
		web.Title = fmt.Sprintf("%s on port %d", name, p.Public)
		if code >= 400 {
			web.ExpectStatus = code
		}
		d.dep(depName+"-http", web)
	}
	return nil
}

// EngineHost is where the published ports of an engine answer.
func EngineHost(engine string) string {
	if u, err := url.Parse(engine); err == nil && u.Hostname() != "" && (u.Scheme == "tcp" || u.Scheme == "https" || u.Scheme == "http" || u.Scheme == "ssh") {
		return u.Hostname()
	}
	return "127.0.0.1"
}

func (d *Draft) kubernetes(ctx context.Context, it Item) error {
	t := config.Target{Kind: config.TargetKubernetes, Kubeconfig: "auto", Context: it.Context, Namespace: it.Namespace}
	if it.Context == inCluster {
		t.Kubeconfig, t.Context = inCluster, ""
	}
	cli, err := kubeClient(it.Context, it.Namespace)
	if err != nil {
		return err
	}
	w, err := cli.GetWorkload(ctx, it.Namespace, it.Resource)
	if err != nil {
		return err
	}
	tgt := d.target(firstNonEmpty(Slug(it.Context), "cluster"), t)
	dep := d.dep(w.Name, config.Dependency{Title: w.Name + " " + w.Kind, Kind: config.KindKubernetes, Target: tgt, Resource: w.Kind + "/" + w.Name, Critical: true, Heal: d.heal("rollout-restart")})
	depName := dep.Name
	if d.opt.AllowChanges && w.Kind == "deployment" {
		dep.Reset = &config.Reset{Strategy: "rollout-restart"}
	}
	if len(w.Images) == 1 {
		if kind, tool := databaseImage(w.Images[0]); kind != "" {
			if tool != "mariadb" {
				tool = ""
			}
			dep.Reset = nil
			d.dep(depName+"-sql", config.Dependency{Title: w.Name + " database", Kind: kind, Critical: true, Via: &config.Via{Target: tgt, Pod: w.Kind + "/" + w.Name, Tool: tool}})
			if d.opt.AllowChanges {
				d.note("%s is watched only: name its database in reset.database to snapshot and restore it", depName+"-sql")
			}
		}
	}
	return nil
}

var instanceRe = regexp.MustCompile(`^i-[0-9a-f]{8,17}$`)

func (d *Draft) ec2(it Item) error {
	if !instanceRe.MatchString(it.InstanceID) {
		return errors.New("an EC2 instance id looks like i-0123456789abcdef0")
	}
	tgt := d.target(firstNonEmpty(Slug(it.Profile), "aws"), config.Target{Kind: config.TargetAWS, Region: it.Region, Profile: it.Profile})
	d.dep(it.InstanceID, config.Dependency{Title: "EC2 " + it.InstanceID, Kind: config.KindEC2, Target: tgt, InstanceID: it.InstanceID, Critical: true, Heal: d.heal("start")})
	return nil
}

// BaselinePersona is the seed set a connected environment starts with.
const BaselinePersona = "baseline"

// Baseline returns the first seed set of a connected environment: it waits
// for what was connected and leaves the data to the reset strategies. It is
// nil when nothing can be reset.
func (d *Draft) Baseline() *seeds.Manifest {
	resets := false
	m := &seeds.Manifest{Title: "Known good, as connected", Description: "Restores what was connected. Add steps here to load demo data after the restore."}
	one := 1.0
	for _, dep := range d.Env.Dependencies {
		resets = resets || dep.Reset != nil
		if dep.Critical {
			m.Steps = append(m.Steps, seeds.Step{Name: "wait for " + dep.Name, Kind: seeds.StepWait, Dependency: dep.Name})
		}
		if dep.Kind == config.KindPostgres || dep.Kind == config.KindMySQL {
			m.Verify = append(m.Verify, seeds.Check{Name: dep.Name + " answers", Kind: "sql", Dependency: dep.Name, Query: "SELECT 1", Expect: &one})
		}
	}
	if !resets {
		return nil
	}
	return m
}

func firstNonEmpty(list ...string) string {
	for _, s := range list {
		if s != "" {
			return s
		}
	}
	return ""
}

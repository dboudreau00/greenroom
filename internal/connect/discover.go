package connect

import (
	"context"
	"encoding/json"
	"errors"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"slices"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/dboudreau00/greenroom/internal/desktop"
	"github.com/dboudreau00/greenroom/internal/targets"
	"github.com/dboudreau00/greenroom/internal/targets/aws"
	"github.com/dboudreau00/greenroom/internal/targets/docker"
	"github.com/dboudreau00/greenroom/internal/targets/kube"
)

const (
	projectLabel = "com.docker.compose.project"
	serviceLabel = "com.docker.compose.service"
	inCluster    = "in-cluster"
)

// Engine is a Docker engine and what runs on it.
type Engine struct {
	Host       string      `json:"host"`
	Label      string      `json:"label"`
	OK         bool        `json:"ok"`
	Message    string      `json:"message"`
	Projects   []Project   `json:"projects"`
	Containers []Container `json:"containers"`
	timedOut   bool
}

// Project is a Compose project.
type Project struct {
	Name       string      `json:"name"`
	Containers []Container `json:"containers"`
}

// Container is one container of an engine.
type Container struct {
	Name     string `json:"name"`
	Image    string `json:"image"`
	State    string `json:"state"`
	Status   string `json:"status"`
	Database string `json:"database,omitempty"`
	ports    []int
}

// Port is a service listening on this machine.
type Port struct {
	Address string `json:"address"`
	Label   string `json:"label"`
}

// Sources is everything there is to pick from.
type Sources struct {
	// Local is false for a caller who is not at this machine; the last
	// three lists are then empty.
	Local  bool               `json:"local"`
	Docker []Engine           `json:"docker"`
	Kube   []kube.ContextInfo `json:"kubernetes"`
	AWS    []aws.ProfileInfo  `json:"aws"`
	Saved  []desktop.Saved    `json:"saved"`
	SSH    []desktop.SSHHost  `json:"ssh"`
	Ports  []Port             `json:"ports"`
}

type engineRef struct{ host, label string }

// engines names the Docker engines of this machine without contacting them.
func engines(ctx context.Context) []engineRef {
	list := []engineRef{{"", "Docker"}}
	seen := map[string]bool{"": true}
	if h := os.Getenv("DOCKER_HOST"); h != "" {
		list[0].label = "Docker (" + h + ")"
		seen[h] = true
	} else if runtime.GOOS == "windows" {
		seen["npipe:////./pipe/docker_engine"] = true
	} else {
		seen["unix:///var/run/docker.sock"] = true
	}
	add := func(host, label string) {
		if host != "" && !seen[host] {
			seen[host] = true
			list = append(list, engineRef{host, label})
		}
	}
	home, _ := os.UserHomeDir()
	metas, _ := filepath.Glob(filepath.Join(home, ".docker", "contexts", "meta", "*", "meta.json"))
	for _, m := range metas {
		b, err := os.ReadFile(m)
		if err != nil {
			continue
		}
		var meta struct {
			Name      string `json:"Name"`
			Endpoints map[string]struct {
				Host string `json:"Host"`
			} `json:"Endpoints"`
		}
		if json.Unmarshal(b, &meta) == nil {
			add(meta.Endpoints["docker"].Host, "Docker context "+meta.Name)
		}
	}
	for _, d := range wslDistros(ctx) {
		add("wsl://"+d, "Docker in WSL ("+d+")")
	}
	return list
}

func isKnownEngine(ctx context.Context, host string) bool {
	for _, e := range engines(ctx) {
		if e.host == host {
			return true
		}
	}
	return false
}

// wslDistros lists running distributions; asking a stopped one would boot it.
func wslDistros(ctx context.Context) []string { return wslList(ctx, "--running") }

// wslList runs wsl.exe -l with one more flag and returns the names.
func wslList(ctx context.Context, flag string) []string {
	if runtime.GOOS != "windows" {
		return nil
	}
	if _, err := exec.LookPath("wsl.exe"); err != nil {
		return nil
	}
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, "wsl.exe", "-l", flag, "-q")
	cmd.WaitDelay = time.Second
	targets.HideConsole(cmd)
	out, err := cmd.Output()
	if err != nil {
		return nil
	}
	var list []string
	for _, line := range strings.Split(strings.ReplaceAll(string(out), "\x00", ""), "\n") {
		if n := strings.TrimSpace(line); n != "" && !strings.HasPrefix(n, "docker-desktop") {
			list = append(list, n)
		}
	}
	return list
}

const engineTimeout = 8 * time.Second

// askEngine is readEngine with a limit that holds even when the engine's
// transport does not give up by itself.
func askEngine(ctx context.Context, ref engineRef) Engine {
	ctx, cancel := context.WithTimeout(ctx, engineTimeout)
	defer cancel()
	done := make(chan Engine, 1)
	go func() { done <- readEngine(ctx, ref) }()
	select {
	case e := <-done:
		if e.OK || ctx.Err() == nil {
			return e
		}
	case <-ctx.Done():
	}
	return Engine{Host: ref.host, Label: ref.label, Projects: []Project{}, Containers: []Container{}, timedOut: true,
		Message: "no answer within " + engineTimeout.String()}
}

func readEngine(ctx context.Context, ref engineRef) Engine {
	e := Engine{Host: ref.host, Label: ref.label, Projects: []Project{}, Containers: []Container{}}
	cli, err := docker.New(docker.Options{Host: ref.host})
	if err != nil {
		e.Message = err.Error()
		return e
	}
	defer cli.Close()
	list, err := cli.List(ctx)
	if err != nil {
		// Without the request it failed on, which says nothing here.
		e.Message = err.Error()
		if i := strings.LastIndex(e.Message, "\": "); i >= 0 {
			e.Message = e.Message[i+3:]
		}
		e.Message, _, _ = strings.Cut(e.Message, " (is Docker Desktop running")
		return e
	}
	e.OK = true
	projects := map[string][]Container{}
	for _, l := range list {
		c := Container{Name: l.Name(), Image: l.Image, State: l.State, Status: l.Status}
		c.Database, _ = databaseImage(l.Image)
		for _, p := range l.Ports {
			if p.Public != 0 {
				c.ports = append(c.ports, p.Public)
			}
		}
		if p := l.Labels[projectLabel]; p != "" {
			projects[p] = append(projects[p], c)
		} else {
			e.Containers = append(e.Containers, c)
		}
	}
	for name, cs := range projects {
		sort.Slice(cs, func(i, j int) bool { return cs[i].Name < cs[j].Name })
		e.Projects = append(e.Projects, Project{Name: name, Containers: cs})
	}
	up := func(cs []Container) bool {
		for _, c := range cs {
			if c.State == "running" {
				return true
			}
		}
		return false
	}
	sort.Slice(e.Projects, func(i, j int) bool {
		if a, b := up(e.Projects[i].Containers), up(e.Projects[j].Containers); a != b {
			return a
		}
		return e.Projects[i].Name < e.Projects[j].Name
	})
	sort.Slice(e.Containers, func(i, j int) bool {
		if a, b := e.Containers[i].State == "running", e.Containers[j].State == "running"; a != b {
			return a
		}
		return e.Containers[i].Name < e.Containers[j].Name
	})
	e.Message = strconv.Itoa(len(list)) + " containers"
	return e
}

var commonPorts = []struct {
	port  int
	label string
	web   bool
}{
	{5432, "Postgres", false}, {5433, "Postgres", false}, {3306, "MySQL", false}, {3307, "MySQL", false},
	{6379, "Redis", false}, {27017, "MongoDB", false}, {80, "Web", true}, {3000, "Web", true}, {4200, "Web", true},
	{5000, "Web", true}, {5173, "Web", true}, {8000, "Web", true}, {8080, "Web", true}, {8081, "Web", true}, {8888, "Web", true},
}

// listening tries the usual ports on loopback.
func listening(ctx context.Context) []Port {
	found := make([]*Port, len(commonPorts))
	var wg sync.WaitGroup
	for i, p := range commonPorts {
		wg.Add(1)
		go func() {
			defer wg.Done()
			d := net.Dialer{Timeout: 400 * time.Millisecond}
			addr := "127.0.0.1:" + strconv.Itoa(p.port)
			conn, err := d.DialContext(ctx, "tcp", addr)
			if err != nil {
				return
			}
			conn.Close()
			if p.web {
				addr = "http://" + addr + "/"
			}
			found[i] = &Port{Address: addr, Label: p.label}
		}()
	}
	wg.Wait()
	out := []Port{}
	for _, p := range found {
		if p != nil {
			out = append(out, *p)
		}
	}
	return out
}

// Discover looks around. local adds what belongs to the person at this
// machine: saved connections, SSH hosts and listening ports.
func Discover(ctx context.Context, local bool) Sources {
	s := Sources{Local: local, Docker: []Engine{}, Kube: []kube.ContextInfo{}, AWS: aws.Profiles(), Saved: []desktop.Saved{}, SSH: []desktop.SSHHost{}, Ports: []Port{}}
	var wg sync.WaitGroup
	run := func(f func()) {
		wg.Add(1)
		go func() { defer wg.Done(); f() }()
	}
	run(func() {
		refs := engines(ctx)
		all := make([]Engine, len(refs))
		var ew sync.WaitGroup
		for i, r := range refs {
			ew.Add(1)
			go func() { defer ew.Done(); all[i] = askEngine(ctx, r) }()
		}
		ew.Wait()
		for _, e := range all {
			if e.OK || e.timedOut {
				s.Docker = append(s.Docker, e)
			}
		}
		if len(s.Docker) == 0 {
			s.Docker = all[:1]
		}
	})
	run(func() {
		if list, err := kube.Contexts(ctx); err == nil && list != nil {
			s.Kube = list
		}
		if os.Getenv("KUBERNETES_SERVICE_HOST") != "" {
			s.Kube = append([]kube.ContextInfo{{Name: inCluster, Current: true}}, s.Kube...)
		}
	})
	if local {
		run(func() { s.Saved = desktop.SavedConnections() })
		run(func() { s.SSH = desktop.SSHHosts() })
		run(func() { s.Ports = listening(ctx) })
	}
	wg.Wait()
	s.dropPublished()
	return s
}

// dropPublished leaves out ports that a listed container already covers.
func (s *Sources) dropPublished() {
	covered := map[string]bool{}
	for _, e := range s.Docker {
		all := append([]Container{}, e.Containers...)
		for _, p := range e.Projects {
			all = append(all, p.Containers...)
		}
		for _, c := range all {
			for _, p := range c.ports {
				covered[strconv.Itoa(p)] = true
			}
		}
	}
	kept := []Port{}
	for _, p := range s.Ports {
		port := strings.TrimSuffix(p.Address[strings.LastIndexByte(p.Address, ':')+1:], "/")
		if !covered[port] {
			kept = append(kept, p)
		}
	}
	s.Ports = kept
}

func kubeClient(context_, namespace string) (*kube.Client, error) {
	if context_ == inCluster {
		return kube.New(kube.Options{Kubeconfig: inCluster, Namespace: namespace})
	}
	return kube.New(kube.Options{Kubeconfig: "auto", Context: context_, Namespace: namespace})
}

// Cluster is what a Kubernetes context offers.
type Cluster struct {
	Namespace  string           `json:"namespace"`
	Namespaces []string         `json:"namespaces"`
	Workloads  []*kube.Workload `json:"workloads"`
}

// BrowseKubernetes lists the workloads of a namespace. Credentials that may
// not list namespaces still see their own.
func BrowseKubernetes(ctx context.Context, context_, namespace string) (*Cluster, error) {
	cli, err := kubeClient(context_, namespace)
	if err != nil {
		return nil, err
	}
	ctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	c := &Cluster{Namespace: cli.Namespace()}
	if c.Workloads, err = cli.Workloads(ctx, ""); err != nil {
		return nil, err
	}
	if c.Namespaces, err = cli.Namespaces(ctx); err != nil {
		c.Namespaces = []string{c.Namespace}
	}
	return c, nil
}

// BrowseEC2 lists the instances of a region.
func BrowseEC2(ctx context.Context, profile, region string) ([]aws.Instance, error) {
	cli, err := aws.NewClient(region, profile)
	if err != nil {
		return nil, errors.New("pick a region: the profile names none")
	}
	ctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	list, err := cli.DescribeInstances(ctx)
	if err != nil {
		return nil, err
	}
	out := []aws.Instance{}
	for _, i := range list {
		if i.State != "terminated" {
			out = append(out, i)
		}
	}
	return out, nil
}

// EngineStatus is a Docker engine of this machine and whether it answers.
type EngineStatus struct {
	Host    string `json:"host"`
	Label   string `json:"label"`
	OK      bool   `json:"ok"`
	Message string `json:"message"`
}

// engineChoices names every engine with its own address, the platform's
// default included, whatever DOCKER_HOST says.
func engineChoices(ctx context.Context) []engineRef {
	def := engineRef{"unix:///var/run/docker.sock", "Docker on this machine"}
	if runtime.GOOS == "windows" {
		def = engineRef{"npipe:////./pipe/docker_engine", "Docker Desktop"}
	}
	list := []engineRef{def}
	current := os.Getenv("DOCKER_HOST")
	for _, e := range engines(ctx) {
		switch {
		case e.host == "" && current != "" && current != def.host:
			label := current
			if d, ok := strings.CutPrefix(current, "wsl://"); ok {
				label = "Docker in WSL (" + d + ")"
			}
			list = append(list, engineRef{current, label})
		case e.host != "" && e.host != def.host:
			list = append(list, e)
		}
	}
	// Distributions that are not running are offered too, and not woken.
	for _, d := range wslList(ctx, "--all") {
		host := "wsl://" + d
		if !slices.ContainsFunc(list, func(e engineRef) bool { return e.host == host }) {
			list = append(list, engineRef{host, "Docker in WSL (" + d + ")"})
		}
	}
	return list
}

// Engines pings the Docker engines of this machine.
func Engines(ctx context.Context) []EngineStatus {
	refs := engineChoices(ctx)
	out := make([]EngineStatus, len(refs))
	running := wslDistros(ctx)
	var wg sync.WaitGroup
	for i, r := range refs {
		if d, ok := strings.CutPrefix(r.host, "wsl://"); ok && !slices.Contains(running, d) {
			out[i] = EngineStatus{Host: r.host, Label: r.label, Message: "the distribution is not running; start it with: wsl -d " + d}
			continue
		}
		wg.Add(1)
		go func() {
			defer wg.Done()
			e := askEngine(ctx, r)
			out[i] = EngineStatus{Host: r.host, Label: r.label, OK: e.OK, Message: e.Message}
		}()
	}
	wg.Wait()
	return out
}

// IsEngine reports whether host is one of the engines Engines lists.
func IsEngine(ctx context.Context, host string) bool {
	for _, e := range engineChoices(ctx) {
		if e.host == host {
			return true
		}
	}
	return false
}

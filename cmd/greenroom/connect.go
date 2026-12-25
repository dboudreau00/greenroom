package main

import (
	"context"
	"errors"
	"fmt"
	"os"
	"strings"
	"text/tabwriter"
	"time"

	"github.com/dboudreau00/greenroom/internal/connect"
	"github.com/dboudreau00/greenroom/internal/desktop"
	"github.com/dboudreau00/greenroom/internal/engine"
)

const connectUsage = `usage: greenroom connect <what>... [--name n] [--title t] [--to env] [--allow-changes] [--dry-run] [--password-env VAR]
  what: postgres://user:pass@host/db, mysql://..., https://..., host:port, user@host (ssh),
        container:NAME, project:COMPOSE-PROJECT, k8s:CONTEXT/NAMESPACE/deployment/NAME,
        ec2:PROFILE/REGION/i-0123456789abcdef0
  without arguments it lists what it finds on this machine`

// parseItem reads one command line argument.
func parseItem(arg, engineHost string) (connect.Item, error) {
	kind, rest, _ := strings.Cut(arg, ":")
	switch kind {
	case "container":
		return connect.Item{Kind: connect.ItemContainer, Engine: engineHost, Container: rest}, nil
	case "project":
		return connect.Item{Kind: connect.ItemProject, Engine: engineHost, Project: rest}, nil
	case "saved":
		return connect.Item{Kind: connect.ItemSaved, Saved: rest}, nil
	case "k8s":
		p := strings.Split(rest, "/")
		if len(p) < 4 {
			return connect.Item{}, errors.New("k8s: wants CONTEXT/NAMESPACE/deployment/NAME")
		}
		// A context name may hold slashes itself (EKS ARNs do).
		n := len(p)
		return connect.Item{Kind: connect.ItemKubernetes, Context: strings.Join(p[:n-3], "/"), Namespace: p[n-3], Resource: p[n-2] + "/" + p[n-1]}, nil
	case "ec2":
		p := strings.Split(rest, "/")
		if len(p) != 3 {
			return connect.Item{}, errors.New("ec2: wants PROFILE/REGION/INSTANCE")
		}
		return connect.Item{Kind: connect.ItemEC2, Profile: p[0], Region: p[1], InstanceID: p[2]}, nil
	}
	return connect.Item{Kind: connect.ItemAddress, Address: arg}, nil
}

func (c *cli) connect(args []string) int {
	fs := newFlags("connect", c.stderr)
	name := fs.String("name", "", "name of the new environment (default: from the title)")
	title := fs.String("title", "", "title of the new environment (default: from the first connection)")
	owner := fs.String("owner", "", "owner shown in the portal")
	to := fs.String("to", "", "add to this environment instead of creating one")
	dockerHost := fs.String("docker-host", "", "Docker engine of container: and project: (unix://, npipe://, tcp://, ssh://user@host, wsl://DISTRO)")
	allow := fs.Bool("allow-changes", false, "let Greenroom heal, snapshot and reset what is connected (default: only watch)")
	pwEnv := fs.String("password-env", "", "environment variable holding the password for saved: connections and addresses without one")
	dry := fs.Bool("dry-run", false, "test the connections without writing anything")
	asJSON := fs.Bool("json", false, "print as JSON")
	if err := fs.Parse(reorder(fs, args)); err != nil {
		return 3
	}
	if fs.NArg() == 0 {
		src := connect.Discover(context.Background(), true)
		if *asJSON {
			c.printJSON(src)
		} else {
			c.printSources(src)
		}
		return 0
	}
	req := engine.ConnectRequest{Env: *to, Name: *name, Title: *title, Owner: *owner, AllowChanges: *allow, Local: true, Actor: "cli"}
	for _, a := range fs.Args() {
		it, err := parseItem(a, *dockerHost)
		if err != nil {
			return c.fail(err)
		}
		if *pwEnv != "" && (it.Kind == connect.ItemSaved || it.Kind == connect.ItemAddress) {
			it.Password = os.Getenv(*pwEnv)
		}
		req.Items = append(req.Items, it)
	}
	if err := c.open(true); err != nil {
		return c.fail(err)
	}
	run := c.eng.Connect
	if *dry {
		run = c.eng.TestConnect
	}
	res, err := run(context.Background(), req)
	if err != nil {
		return c.fail(err)
	}
	down := 0
	for _, r := range res.Results {
		if !r.OK {
			down++
		}
	}
	code := 0
	if down > 0 {
		code = 1
	}
	if *asJSON {
		c.printJSON(res)
		return code
	}
	tw := tabwriter.NewWriter(c.stdout, 2, 4, 2, ' ', 0)
	for _, r := range res.Results {
		st := "up"
		if !r.OK {
			st = "DOWN"
		}
		fmt.Fprintf(tw, "  %s\t%s\t%s\t%s\t%s\n", st, r.Dep, r.Kind, r.Latency.Round(time.Millisecond), r.Message)
	}
	tw.Flush()
	for _, n := range res.Notes {
		fmt.Fprintf(c.stdout, "  note: %s\n", n)
	}
	switch {
	case *dry:
		fmt.Fprintf(c.stdout, "\nnothing written (--dry-run)\n")
		return code
	case *to != "":
		fmt.Fprintf(c.stdout, "\nadded %d dependencies to %s\n", len(res.Dependencies), res.Name)
	default:
		fmt.Fprintf(c.stdout, "\ncreated %s in %s\n", res.Name, res.Dir)
	}
	fmt.Fprintf(c.stdout, "  greenroom check %s\n", res.Name)
	for _, s := range res.Snapshots {
		fmt.Fprintf(c.stdout, "  greenroom snapshot %s %s\n", res.Name, s)
	}
	if res.Resets {
		fmt.Fprintf(c.stdout, "  greenroom reset %s\n", res.Name)
	}
	fmt.Fprintln(c.stdout, "  greenroom serve --open")
	return code
}

func (c *cli) printSources(s connect.Sources) {
	tw := tabwriter.NewWriter(c.stdout, 2, 4, 2, ' ', 0)
	row := func(what, detail string) { fmt.Fprintf(tw, "  %s\t%s\n", what, detail) }
	for _, e := range s.Docker {
		if !e.OK {
			fmt.Fprintf(tw, "%s: %s\n", e.Label, e.Message)
			continue
		}
		flag := ""
		if e.Host != "" {
			flag = "  (add --docker-host " + e.Host + ")"
		}
		fmt.Fprintf(tw, "%s%s\n", e.Label, flag)
		for _, p := range e.Projects {
			up := 0
			for _, ct := range p.Containers {
				if ct.State == "running" {
					up++
				}
			}
			row("project:"+p.Name, fmt.Sprintf("%d of %d containers running", up, len(p.Containers)))
		}
		for _, ct := range e.Containers {
			row("container:"+ct.Name, ct.Image+", "+ct.Status)
		}
	}
	section := func(title string, n int) bool {
		if n > 0 {
			fmt.Fprintln(tw, title)
		}
		return n > 0
	}
	if section("Kubernetes contexts", len(s.Kube)) {
		for _, k := range s.Kube {
			ns := k.Namespace
			if ns == "" {
				ns = "default"
			}
			row("k8s:"+k.Name+"/"+ns+"/deployment/NAME", "")
		}
	}
	if section("AWS profiles", len(s.AWS)) {
		for _, a := range s.AWS {
			row("ec2:"+a.Name+"/"+a.Region+"/INSTANCE", "")
		}
	}
	if section("Saved connections", len(s.Saved)) {
		for _, v := range s.Saved {
			row("saved:"+v.ID, v.Name+" ("+v.Tool+")")
		}
	}
	if section("SSH hosts", len(s.SSH)) {
		for _, h := range s.SSH {
			row("ssh://"+h.Alias, h.Host)
		}
	}
	if section("Listening on this machine", len(s.Ports)) {
		for _, p := range s.Ports {
			row(p.Address, p.Label)
		}
	}
	tw.Flush()
	fmt.Fprintln(c.stdout, "\n"+connectUsage)
}

func (c *cli) tools(args []string) int {
	fs := newFlags("tools", c.stderr)
	asJSON := fs.Bool("json", false, "print as JSON")
	if err := fs.Parse(reorder(fs, args)); err != nil {
		return 3
	}
	list, missing := desktop.Tools()
	if *asJSON {
		c.printJSON(list)
		return 0
	}
	tw := tabwriter.NewWriter(c.stdout, 2, 4, 2, ' ', 0)
	fmt.Fprintln(tw, "ID\tTOOL\tOPENS\tPATH")
	for _, t := range list {
		fmt.Fprintf(tw, "%s\t%s\t%s\t%s\n", t.ID, t.Name, strings.Join(t.Opens, ", "), t.Path)
	}
	tw.Flush()
	if len(missing) > 0 {
		fmt.Fprintf(c.stdout, "\nnot installed: %s\n", strings.Join(missing, ", "))
	}
	return 0
}

// openIn opens a dependency, or without one the environment's folder.
func (c *cli) openIn(args []string) int {
	fs := newFlags("open", c.stderr)
	with := fs.String("with", "", "tool to use, such as dbeaver, psql or docker.shell (default: list them)")
	if err := fs.Parse(reorder(fs, args)); err != nil {
		return 3
	}
	if fs.NArg() < 1 {
		return c.fail(errors.New("usage: greenroom open <env> [dependency] [--with tool]"))
	}
	if err := c.load(true); err != nil {
		return c.fail(err)
	}
	v, err := c.eng.Env(fs.Arg(0))
	if err != nil {
		return c.fail(err)
	}
	ctx := context.Background()
	dep := fs.Arg(1)
	if *with == "" {
		ways := &engine.Ways{Options: c.eng.FolderOptions(v)}
		if dep != "" {
			if ways, err = c.eng.Ways(ctx, v, dep, true); err != nil {
				return c.fail(err)
			}
		}
		if ways.Address != "" {
			fmt.Fprintln(c.stdout, ways.Address)
		}
		if len(ways.Options) == 0 {
			fmt.Fprintln(c.stdout, "no installed tool opens this")
			return 1
		}
		tw := tabwriter.NewWriter(c.stdout, 2, 4, 2, ' ', 0)
		for _, o := range ways.Options {
			fmt.Fprintf(tw, "  --with %s\t%s\t%s\n", o.ID, o.Label, o.Note)
		}
		tw.Flush()
		return 0
	}
	var o desktop.Option
	if dep == "" {
		o, err = c.eng.OpenFolder(v, *with, "cli")
	} else {
		o, err = c.eng.OpenDependency(ctx, v, dep, *with, "cli")
	}
	if err != nil {
		return c.fail(err)
	}
	fmt.Fprintf(c.stdout, "opened %s\n", o.Tool)
	return 0
}

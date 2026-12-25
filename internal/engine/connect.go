package engine

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"unicode"

	"github.com/dboudreau00/greenroom/internal/config"
	"github.com/dboudreau00/greenroom/internal/connect"
	"github.com/dboudreau00/greenroom/internal/probe"
	"github.com/dboudreau00/greenroom/internal/registry"
	"github.com/dboudreau00/greenroom/internal/seeds"
	"github.com/dboudreau00/greenroom/internal/state"
)

// ConnectRequest attaches things that already run: to a new environment, or
// to an existing one when Env is set.
type ConnectRequest struct {
	Env   string         `json:"env,omitempty"`
	Name  string         `json:"name,omitempty"`
	Title string         `json:"title,omitempty"`
	Owner string         `json:"owner,omitempty"`
	Items []connect.Item `json:"items"`
	// AllowChanges adds heal actions, snapshots and resets. Without it
	// Greenroom only watches.
	AllowChanges bool `json:"allowChanges"`

	// Local is set by the server and the CLI, never by a client.
	Local bool   `json:"-"`
	Actor string `json:"-"`
}

// ConnectResult is what a request became.
type ConnectResult struct {
	Name         string              `json:"name"`
	Title        string              `json:"title"`
	Dependencies []config.Dependency `json:"dependencies"`
	Results      []probe.Result      `json:"results"`
	Notes        []string            `json:"notes"`
	// Resets is true when the environment can be reset; Snapshots lists
	// what needs a first snapshot before that.
	Resets    bool     `json:"resets"`
	Snapshots []string `json:"snapshots"`
	Dir       string   `json:"dir,omitempty"`
}

// connection is a request resolved into files, not yet written.
type connection struct {
	draft    *connect.Draft
	env      *config.Environment
	text     []byte
	baseline *seeds.Manifest
	existing *Env
}

// TestConnect resolves a request and probes the result without writing.
func (e *Engine) TestConnect(ctx context.Context, req ConnectRequest) (*ConnectResult, error) {
	c, err := e.resolveConnection(ctx, req)
	if err != nil {
		return nil, err
	}
	return c.probe(ctx), nil
}

// Connect resolves a request, probes it and writes it. A dependency that is
// down does not stop it: the environment then starts out RED.
func (e *Engine) Connect(ctx context.Context, req ConnectRequest) (*ConnectResult, error) {
	if req.Env == "" && req.Name != "" && !config.ValidName(req.Name) {
		return nil, fmt.Errorf("environment name %q: use lower case letters, digits, dots, dashes and underscores", req.Name)
	}
	c, err := e.resolveConnection(ctx, req)
	if err != nil {
		return nil, err
	}
	res := c.probe(ctx)
	e.createMu.Lock()
	defer e.createMu.Unlock()
	if c.existing != nil {
		err = e.extendEnv(c)
	} else {
		err = e.installEnv(c.env.Name, c.write)
	}
	if err != nil {
		return nil, err
	}
	res.Dir = filepath.Join(e.ws.EnvironmentsDir, c.env.Name)
	e.setLatest(c.env.Name, res.Results)
	var samples []state.Sample
	for _, r := range res.Results {
		samples = append(samples, r.Sample())
	}
	if err := e.store.AppendSamples(c.env.Name, samples); err != nil {
		e.log.Warn("append samples", "env", c.env.Name, "err", err)
	}
	e.log.Info("connected", "env", c.env.Name, "dependencies", strings.Join(c.draft.Added, ","), "changes", req.AllowChanges, "actor", req.Actor)
	return res, nil
}

func cleanLine(s string, limit int) string {
	s = strings.TrimSpace(strings.Map(func(r rune) rune {
		if unicode.IsControl(r) {
			return -1
		}
		return r
	}, s))
	if r := []rune(s); len(r) > limit {
		s = string(r[:limit])
	}
	return s
}

func (e *Engine) resolveConnection(ctx context.Context, req ConnectRequest) (*connection, error) {
	c := &connection{}
	base := &config.Environment{Name: req.Name, Title: cleanLine(req.Title, 80), Owner: cleanLine(req.Owner, 80)}
	secrets := map[string]string{}
	var old []byte
	if req.Env != "" {
		v, err := e.Env(req.Env)
		if err != nil {
			return nil, err
		}
		c.existing = v
		// The file as written, with its ${VAR} placeholders.
		if old, err = os.ReadFile(v.Config.Path); err != nil {
			return nil, err
		}
		base = &config.Environment{}
		if err := json.Unmarshal(config.StripComments(old), base); err != nil {
			return nil, err
		}
		base.Name = v.Config.Name
		if secrets, err = config.ReadSecrets(v.Config.Dir); err != nil {
			return nil, err
		}
	}
	before := map[string]bool{}
	for name := range base.Targets {
		before[name] = true
	}
	d, err := connect.Build(ctx, base, req.Items, connect.Options{Local: req.Local, AllowChanges: req.AllowChanges})
	if err != nil {
		return nil, err
	}
	c.draft = d
	if c.existing == nil {
		if base.Title == "" {
			base.Title = suggestTitle(req.Items, d)
		}
		if base.Name == "" {
			base.Name = connect.Slug(base.Title)
		}
		if base.Name == "" {
			base.Name = "connected"
		}
	}
	d.NameTemplates(base.Name)
	if c.existing == nil || len(c.existing.Seeds) == 0 {
		if c.baseline = d.Baseline(); c.baseline != nil {
			base.Pin = config.Pin{Persona: connect.BaselinePersona, Version: 1}
		}
	}
	if c.existing == nil {
		if c.text, err = json.MarshalIndent(base, "", "  "); err != nil {
			return nil, err
		}
		c.text = append(c.text, '\n')
	} else if c.text, err = extendText(old, base, d.Added, before, c.baseline != nil); err != nil {
		return nil, err
	}
	all := map[string]string{}
	for k, v := range secrets {
		all[k] = v
	}
	for k, v := range d.Secrets {
		all[k] = v
	}
	dir := filepath.Join(e.ws.EnvironmentsDir, base.Name)
	if c.env, err = config.ParseEnvironment(dir, c.text, all); err != nil {
		return nil, err
	}
	return c, nil
}

// extendText adds the new dependencies and targets to the text of an
// environment.json, keeping its comments and layout.
func extendText(b []byte, env *config.Environment, added []string, before map[string]bool, pin bool) ([]byte, error) {
	var deps []any
	for _, name := range added {
		dep, _ := env.Dependency(name)
		deps = append(deps, dep)
	}
	b, err := seeds.AppendTopLevel(b, "dependencies", deps...)
	if err != nil {
		return nil, err
	}
	for name, t := range env.Targets {
		if before[name] {
			continue
		}
		if b, err = seeds.SetIn(b, "targets", name, t); err != nil {
			return nil, err
		}
	}
	if pin {
		return seeds.SetPinText(b, env.Pin.Persona, env.Pin.Version)
	}
	return b, nil
}

func suggestTitle(items []connect.Item, d *connect.Draft) string {
	it := items[0]
	for _, s := range []string{it.Project, it.Container, it.Namespace} {
		if s != "" {
			return s
		}
	}
	if dep, ok := d.Env.Dependency(d.Added[0]); ok {
		return dep.Name
	}
	return ""
}

// probe checks the added dependencies.
func (c *connection) probe(ctx context.Context) *ConnectResult {
	only := *c.env
	only.Dependencies = nil
	res := &ConnectResult{Name: c.env.Name, Title: c.env.DisplayTitle(), Notes: c.draft.Notes, Resets: c.baseline != nil, Snapshots: []string{}, Dependencies: []config.Dependency{}}
	if res.Notes == nil {
		res.Notes = []string{}
	}
	for _, name := range c.draft.Added {
		dep, ok := c.env.Dependency(name)
		if !ok {
			continue
		}
		only.Dependencies = append(only.Dependencies, *dep)
		res.Dependencies = append(res.Dependencies, RedactDependency(*dep))
		if dep.Reset != nil && dep.Reset.Strategy == "template" {
			res.Snapshots = append(res.Snapshots, dep.Name)
		}
	}
	reg := registry.New(&only)
	defer reg.Close()
	res.Results = probe.New(&only, reg).ProbeAll(ctx)
	return res
}

// write fills a new environment directory.
func (c *connection) write(dir string) error {
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}
	if err := config.WriteSecrets(dir, c.draft.Secrets); err != nil {
		return err
	}
	if c.baseline != nil {
		if err := config.WriteJSON(filepath.Join(dir, config.SeedsDirName, connect.BaselinePersona, "v1", config.SeedFile), c.baseline); err != nil {
			return err
		}
	}
	return config.WriteText(filepath.Join(dir, config.EnvironmentFile), c.text)
}

// extendEnv writes into an existing environment, whose file must be the one
// the connection was resolved against.
func (e *Engine) extendEnv(c *connection) error {
	v, err := e.Env(c.existing.Config.Name)
	if err != nil {
		return err
	}
	if v != c.existing {
		return errors.New("the environment was reloaded in the meantime; try again")
	}
	if err := c.write(v.Config.Dir); err != nil {
		return err
	}
	if err := e.Reload(); err != nil {
		e.log.Warn("reload after connect", "env", v.Config.Name, "err", err)
	}
	_, err = e.Env(v.Config.Name)
	return err
}

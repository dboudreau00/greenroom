package engine

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/dboudreau00/greenroom/internal/config"
	"github.com/dboudreau00/greenroom/internal/connect"
	"github.com/dboudreau00/greenroom/internal/example"
	"github.com/dboudreau00/greenroom/internal/seeds"
	"github.com/dboudreau00/greenroom/internal/targets"
)

// SetupState is what the first-run panel shows.
type SetupState struct {
	Workspace string `json:"workspace"`
	// DockerHost is the engine targets without a host use. FromProcess says
	// it comes from DOCKER_HOST where Greenroom was started, which the
	// workspace setting does not override.
	DockerHost   string                 `json:"dockerHost"`
	FromProcess  bool                   `json:"fromProcess"`
	Engines      []connect.EngineStatus `json:"engines"`
	Environments int                    `json:"environments"`
	// Example is true once the bundled example environment exists.
	Example bool `json:"example"`
}

// Setup reports the workspace's first-run state and pings the Docker
// engines of this machine.
func (e *Engine) Setup(ctx context.Context) SetupState {
	s := SetupState{Workspace: e.ws.BaseDir, DockerHost: e.dockerHost(), FromProcess: e.processDockerHost != "",
		Engines: connect.Engines(ctx), Environments: len(e.Envs())}
	if s.FromProcess {
		s.DockerHost = e.processDockerHost
	}
	_, err := e.Env(example.Name)
	s.Example = err == nil
	return s
}

func (e *Engine) dockerHost() string {
	e.mu.RLock()
	defer e.mu.RUnlock()
	return e.ws.DockerHost
}

// ErrFixed is returned when a setting is decided outside the workspace.
var ErrFixed = errors.New("DOCKER_HOST is set where Greenroom runs; change it there")

// SetDockerHost chooses the Docker engine for targets that name none and
// saves it in greenroom.json. host is one of the engines Setup lists, or
// empty for the platform's default.
func (e *Engine) SetDockerHost(ctx context.Context, host, actor string) error {
	if e.processDockerHost != "" {
		return ErrFixed
	}
	if host != "" && !connect.IsEngine(ctx, host) {
		return fmt.Errorf("%q is not a Docker engine found on this machine", host)
	}
	e.createMu.Lock()
	defer e.createMu.Unlock()
	path := filepath.Join(e.ws.BaseDir, config.WorkspaceFile)
	b, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		b, err = []byte("{}\n"), nil
	}
	if err != nil {
		return err
	}
	if b, err = seeds.SetTopLevel(b, "dockerHost", host); err != nil {
		return fmt.Errorf("%s: %w", path, err)
	}
	if err := config.WriteText(path, b); err != nil {
		return err
	}
	e.mu.Lock()
	e.ws.DockerHost = host
	e.mu.Unlock()
	applyDockerHost(host)
	if err := e.Reload(); err != nil {
		e.log.Warn("reload after setup", "err", err)
	}
	e.log.Info("docker engine chosen", "host", host, "actor", actor)
	return nil
}

// applyDockerHost makes host the default for every Docker client made from
// here on, and for the tools Greenroom starts.
func applyDockerHost(host string) {
	if host == "" {
		os.Unsetenv("DOCKER_HOST")
		return
	}
	os.Setenv("DOCKER_HOST", host)
}

// ExampleResult is the outcome of installing the bundled example.
type ExampleResult struct {
	Name string `json:"name"`
	// Command starts the example's containers; Started says Greenroom ran
	// it, Error why that did not work.
	Command string `json:"command"`
	Started bool   `json:"started"`
	Error   string `json:"error,omitempty"`
}

// InstallExample adds the bundled example environment and, with start,
// brings its containers up with Docker Compose.
func (e *Engine) InstallExample(ctx context.Context, start bool, actor string) (*ExampleResult, error) {
	e.createMu.Lock()
	err := e.installEnv(example.Name, func(dir string) error {
		_, err := example.Extract(dir, false)
		return err
	})
	e.createMu.Unlock()
	if err != nil {
		return nil, err
	}
	v, err := e.Env(example.Name)
	if err != nil {
		return nil, err
	}
	argv := composeUp(os.Getenv("DOCKER_HOST"), filepath.Join(v.Config.Dir, "docker-compose.yml"))
	res := &ExampleResult{Name: example.Name, Command: targets.ShellJoin(argv)}
	e.log.Info("example installed", "env", example.Name, "start", start, "actor", actor)
	if !start {
		return res, nil
	}
	run, err := v.Registry.Local().Run(ctx, targets.RunSpec{Argv: argv, Timeout: 5 * time.Minute}, nil)
	switch {
	case err != nil:
		res.Error = err.Error()
	case !run.OK():
		res.Error = run.Error().Error()
	default:
		res.Started = true
		e.probeEnv(ctx, v)
	}
	return res, nil
}

// composeUp is the command that starts a Compose file on the engine host
// names. An engine inside WSL is driven from inside WSL, where the file is
// under /mnt.
func composeUp(host, file string) []string {
	if distro, ok := strings.CutPrefix(host, "wsl://"); ok {
		return []string{"wsl.exe", "-d", distro, "--exec", "docker", "compose", "-f", wslPath(file), "up", "-d", "--wait"}
	}
	return []string{"docker", "compose", "-f", file, "up", "-d", "--wait"}
}

// wslPath turns C:\a\b into /mnt/c/a/b.
func wslPath(p string) string {
	if len(p) < 3 || p[1] != ':' {
		return p
	}
	return "/mnt/" + strings.ToLower(p[:1]) + strings.ReplaceAll(p[2:], `\`, "/")
}

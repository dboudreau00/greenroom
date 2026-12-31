package engine

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/dboudreau00/greenroom/internal/config"
	"github.com/dboudreau00/greenroom/internal/example"
)

func TestComposeCommand(t *testing.T) {
	got := strings.Join(composeUp("wsl://Ubuntu-24.04", `C:\Users\me\My Demos\environments\acme-demo\docker-compose.yml`), "|")
	want := "wsl.exe|-d|Ubuntu-24.04|--exec|docker|compose|-f|/mnt/c/Users/me/My Demos/environments/acme-demo/docker-compose.yml|up|-d|--wait"
	if got != want {
		t.Errorf("wsl:\n got %s\nwant %s", got, want)
	}
	if got := composeUp("ssh://me@host", "/srv/x.yml"); got[0] != "docker" || got[3] != "/srv/x.yml" {
		t.Errorf("other engines: %v", got)
	}
	for in, want := range map[string]string{`D:\a`: "/mnt/d/a", "/srv/a": "/srv/a", "a": "a", `\\server\share\a`: `\\server\share\a`} {
		if got := wslPath(in); got != want {
			t.Errorf("wslPath(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestSetDockerHost(t *testing.T) {
	t.Setenv("DOCKER_HOST", "")
	os.Unsetenv("DOCKER_HOST")
	e := emptyEngine(t)
	ctx := context.Background()
	path := filepath.Join(e.ws.BaseDir, config.WorkspaceFile)
	os.WriteFile(path, []byte("{\n  // keep\n  \"probeInterval\": \"30s\"\n}\n"), 0o644)
	if err := e.SetDockerHost(ctx, "tcp://10.9.9.9:2375", "t"); err == nil {
		t.Fatal("an engine that was not found was accepted")
	}
	def := e.Setup(ctx).Engines[0].Host
	if err := e.SetDockerHost(ctx, def, "t"); err != nil {
		t.Fatal(err)
	}
	b, _ := os.ReadFile(path)
	if !strings.Contains(string(b), "// keep") || !strings.Contains(string(b), `"probeInterval": "30s"`) {
		t.Errorf("the rest of greenroom.json was not kept:\n%s", b)
	}
	ws, err := config.LoadWorkspace(e.ws.BaseDir)
	if err != nil || ws.DockerHost != def {
		t.Fatalf("saved %q, %v", ws.DockerHost, err)
	}
	if os.Getenv("DOCKER_HOST") != def {
		t.Errorf("not applied: DOCKER_HOST=%q", os.Getenv("DOCKER_HOST"))
	}
	if st := e.Setup(ctx); st.DockerHost != def || st.FromProcess {
		t.Errorf("%+v", st)
	}
	if err := e.SetDockerHost(ctx, "", "t"); err != nil || os.Getenv("DOCKER_HOST") != "" {
		t.Errorf("back to the default: %v, DOCKER_HOST=%q", err, os.Getenv("DOCKER_HOST"))
	}
}

func TestDockerHostFromTheProcessWins(t *testing.T) {
	t.Setenv("DOCKER_HOST", "tcp://127.0.0.1:1")
	e := emptyEngine(t)
	if err := e.SetDockerHost(context.Background(), "", "t"); err != ErrFixed {
		t.Errorf("got %v", err)
	}
	if st := e.Setup(context.Background()); !st.FromProcess || st.DockerHost != "tcp://127.0.0.1:1" {
		t.Errorf("%+v", st)
	}
}

func TestInstallExample(t *testing.T) {
	e := emptyEngine(t)
	res, err := e.InstallExample(context.Background(), false, "t")
	if err != nil {
		t.Fatal(err)
	}
	if res.Name != example.Name || res.Started || !strings.Contains(res.Command, "compose") || !strings.Contains(res.Command, "docker-compose.yml") {
		t.Errorf("%+v", res)
	}
	v, err := e.Env(example.Name)
	if err != nil || len(v.Seeds) == 0 {
		t.Fatalf("the example did not load: %v", err)
	}
	if !e.Setup(context.Background()).Example {
		t.Error("setup does not see the example")
	}
	if _, err := e.InstallExample(context.Background(), false, "t"); err == nil {
		t.Error("the example was installed twice")
	}
}

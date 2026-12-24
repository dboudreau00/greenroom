package engine

import (
	"context"
	"net"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/dboudreau00/greenroom/internal/config"
	"github.com/dboudreau00/greenroom/internal/connect"
	"github.com/dboudreau00/greenroom/internal/desktop"
)

func listener(t *testing.T) string {
	t.Helper()
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { ln.Close() })
	return ln.Addr().String()
}

func TestConnectWatchOnly(t *testing.T) {
	e := emptyEngine(t)
	addr := listener(t)
	req := ConnectRequest{Title: "My  Demo!", Items: []connect.Item{{Address: addr}}}
	if _, err := e.TestConnect(context.Background(), req); err != nil {
		t.Fatal(err)
	}
	if len(e.Envs()) != 0 {
		t.Fatal("a test wrote an environment")
	}
	res, err := e.Connect(context.Background(), req)
	if err != nil {
		t.Fatal(err)
	}
	if res.Name != "my-demo" || len(res.Results) != 1 || !res.Results[0].OK || res.Resets {
		t.Fatalf("%+v", res)
	}
	rep, err := e.Check(context.Background(), "my-demo", CheckOptions{Drift: true})
	if err != nil || rep.Readiness != Green {
		t.Fatalf("a watched environment that is up should be green: %+v %v", rep, err)
	}
	if _, err := e.Connect(context.Background(), req); err == nil {
		t.Error("the same name was taken twice")
	}
}

func TestConnectAddsToAnEnvironment(t *testing.T) {
	e := emptyEngine(t)
	first, second := listener(t), listener(t)
	dir := filepath.Join(e.ws.EnvironmentsDir, "shop")
	os.MkdirAll(dir, 0o755)
	os.WriteFile(filepath.Join(dir, config.EnvironmentFile), []byte("{\n  // ours\n  \"dependencies\": [\n    { \"name\": \"web\", \"kind\": \"tcp\", \"address\": \"${WEB:-"+first+"}\" }\n  ]\n}\n"), 0o644)
	if err := e.Reload(); err != nil {
		t.Fatal(err)
	}
	res, err := e.Connect(context.Background(), ConnectRequest{Env: "shop", AllowChanges: true, Items: []connect.Item{{Address: second}, {Address: "postgres://app:s3cret@127.0.0.1:1/web"}}})
	if err != nil {
		t.Fatal(err)
	}
	b, _ := os.ReadFile(filepath.Join(dir, config.EnvironmentFile))
	for _, want := range []string{"// ours", "${WEB:-", "${WEB_2_PASSWORD}", `"persona": "baseline"`} {
		if !strings.Contains(string(b), want) {
			t.Errorf("missing %q in\n%s", want, b)
		}
	}
	if strings.Contains(string(b), "s3cret") {
		t.Error("the password is in environment.json")
	}
	if !res.Resets || len(res.Snapshots) != 1 || res.Snapshots[0] != "web-2" {
		t.Errorf("%+v", res)
	}
	v, err := e.Env("shop")
	if err != nil || len(v.Config.Dependencies) != 3 || len(v.Seeds) != 1 || len(v.Seeds[0].Problems) != 0 {
		t.Fatalf("%+v %v", v, err)
	}
	if !strings.Contains(v.Config.Dependencies[2].DSN, "s3cret") {
		t.Error("the password is not filled in when the environment loads")
	}
	for _, d := range res.Dependencies {
		if strings.Contains(d.DSN, "s3cret") {
			t.Error("the password is in the response")
		}
	}
}

func TestOpenDependency(t *testing.T) {
	e := emptyEngine(t)
	var got desktop.Launch
	e.startTool = func(l desktop.Launch) error { got = l; return nil }
	if _, err := e.Connect(context.Background(), ConnectRequest{Name: "x", Items: []connect.Item{{Address: "http://127.0.0.1:1/a?b=1"}}}); err != nil {
		t.Fatal(err)
	}
	v, _ := e.Env("x")
	dep := v.Config.Dependencies[0].Name
	if _, err := e.OpenDependency(context.Background(), v, dep, "browser.open", "t"); err != nil {
		t.Fatal(err)
	}
	if got.Argv[len(got.Argv)-1] != "http://127.0.0.1:1/a?b=1" {
		t.Errorf("%v", got.Argv)
	}
	if _, err := e.OpenDependency(context.Background(), v, dep, "files.open", "t"); err == nil {
		t.Error("a web page was opened as a folder")
	}
	if _, err := e.OpenDependency(context.Background(), v, "nope", "browser", "t"); err == nil {
		t.Error("an unknown dependency was opened")
	}
}

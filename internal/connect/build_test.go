package connect

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"

	"github.com/dboudreau00/greenroom/internal/config"
)

func build(t *testing.T, opt Options, items ...Item) *Draft {
	t.Helper()
	d, err := Build(context.Background(), &config.Environment{Name: "x"}, items, opt)
	if err != nil {
		t.Fatal(err)
	}
	return d
}

func TestPasswordStaysOutOfTheFile(t *testing.T) {
	const pw = `a$b${HOME}@:/%é`
	dsn := url.URL{Scheme: "postgres", User: url.UserPassword("app", pw), Host: "127.0.0.1:5432", Path: "/shop"}
	d := build(t, Options{}, Item{Address: dsn.String()})
	b, _ := json.Marshal(d.Env)
	if strings.Contains(string(b), "a$b") || strings.Contains(string(b), url.QueryEscape(pw)) {
		t.Fatalf("the password is in the environment: %s", b)
	}
	env, err := config.ParseEnvironment(t.TempDir(), b, d.Secrets)
	if err != nil {
		t.Fatal(err)
	}
	u, err := url.Parse(env.Dependencies[0].DSN)
	if err != nil {
		t.Fatal(err)
	}
	if got, _ := u.User.Password(); got != pw {
		t.Fatalf("password reads back as %q, want %q", got, pw)
	}
}

func TestResetsOnlyWhereASnapshotRestores(t *testing.T) {
	items := []Item{{Address: "postgres://a@127.0.0.1/shop"}, {Address: "postgres://a@127.0.0.1/postgres"}, {Address: "mysql://a@127.0.0.1/crm"}}
	d := build(t, Options{AllowChanges: true}, items...)
	for i, want := range []bool{true, false, false} {
		if got := d.Env.Dependencies[i].Reset != nil; got != want {
			t.Errorf("%s: reset %v, want %v", d.Env.Dependencies[i].Name, got, want)
		}
	}
	if d.Baseline() == nil {
		t.Error("no baseline although shop can be reset")
	}
	if len(d.Notes) != 2 {
		t.Errorf("notes: %q", d.Notes)
	}
	d = build(t, Options{}, items...)
	for _, dep := range d.Env.Dependencies {
		if dep.Reset != nil || dep.Heal != nil || dep.Snapshot != nil {
			t.Errorf("%s can be changed although changes were not allowed", dep.Name)
		}
	}
	if d.Baseline() != nil {
		t.Error("a watched environment got a seed set")
	}
}

func TestSignInPageCountsAsUp(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(401) }))
	defer srv.Close()
	d := build(t, Options{}, Item{Address: srv.URL + "/a$b"})
	if d.Env.Dependencies[0].ExpectStatus != 401 {
		t.Errorf("expectStatus %d", d.Env.Dependencies[0].ExpectStatus)
	}
	if got := d.Env.Dependencies[0].URL; !strings.HasSuffix(got, "/a$$b") {
		t.Errorf("a dollar sign in the URL would be expanded: %s", got)
	}
}

func TestRefusals(t *testing.T) {
	for name, it := range map[string]Item{
		"metadata by address":   {Address: "http://169.254.169.254/"},
		"metadata by number":    {Address: "http://2852039166/"},
		"metadata by name":      {Address: "metadata.google.internal:80"},
		"metadata as database":  {Address: "postgres://a@169.254.169.254/x"},
		"key file, not local":   {Address: "ssh -i /root/.ssh/id me@127.0.0.1"},
		"saved, not local":      {Kind: ItemSaved, Saved: "x"},
		"engine not discovered": {Kind: ItemContainer, Engine: "tcp://10.1.2.3:2375", Container: "x"},
		"instance id":           {Kind: ItemEC2, InstanceID: "i-1; rm"},
		"unknown kind":          {Kind: "command"},
	} {
		if _, err := Build(context.Background(), &config.Environment{}, []Item{it}, Options{}); err == nil {
			t.Errorf("%s was accepted", name)
		}
	}
	if _, err := Build(context.Background(), &config.Environment{}, make([]Item, maxItems+1), Options{}); err == nil {
		t.Error("no limit on items")
	}
}

// fakeEngine serves the list and inspect calls of a Docker engine.
func fakeEngine(t *testing.T, containers ...map[string]any) string {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("API-Version", "1.44")
		switch {
		case r.URL.Path == "/_ping":
			io.WriteString(w, "OK")
		case strings.HasSuffix(r.URL.Path, "/containers/json"):
			json.NewEncoder(w).Encode(containers)
		default:
			for _, c := range containers {
				if strings.Contains(r.URL.Path, "/containers"+c["Names"].([]string)[0]+"/json") {
					json.NewEncoder(w).Encode(map[string]any{"Id": "abc", "Name": c["Names"].([]string)[0], "State": map[string]any{"Status": c["State"], "Running": c["State"] == "running"},
						"Config": map[string]any{"Image": c["Image"], "Env": c["env"]}})
					return
				}
			}
			w.WriteHeader(404)
		}
	}))
	t.Cleanup(srv.Close)
	return strings.Replace(srv.URL, "http://", "tcp://", 1)
}

func TestComposeProject(t *testing.T) {
	label := func(service string) map[string]string {
		return map[string]string{projectLabel: "shop", serviceLabel: service}
	}
	engine := fakeEngine(t,
		map[string]any{"Names": []string{"/shop-db-1"}, "Image": "postgres:16", "State": "running", "Labels": label("db"), "env": []string{"POSTGRES_DB=orders"}},
		map[string]any{"Names": []string{"/shop-blog-1"}, "Image": "mariadb:11", "State": "running", "Labels": label("blog"), "env": []string{"MARIADB_DATABASE=blog"}},
		map[string]any{"Names": []string{"/shop-migrate-1"}, "Image": "migrate", "State": "exited", "Status": "Exited (0) 2 minutes ago", "Labels": label("migrate")},
		map[string]any{"Names": []string{"/shop-worker-1"}, "Image": "worker", "State": "exited", "Status": "Exited (1) 2 minutes ago", "Labels": label("worker")},
		map[string]any{"Names": []string{"/other"}, "Image": "nginx", "State": "running"})
	d := build(t, Options{Local: true, AllowChanges: true}, Item{Kind: ItemProject, Engine: engine, Project: "shop"})
	if got := strings.Join(d.Added, " "); got != "db db-container blog blog-container worker" {
		t.Fatalf("dependencies: %s", got)
	}
	if len(d.Env.Targets) != 1 {
		t.Errorf("targets: %v", d.Env.Targets)
	}
	db, _ := d.Env.Dependency("db")
	if db.Via == nil || db.Via.Container != "shop-db-1" || db.DSN != "" || db.Reset == nil {
		t.Errorf("db: %+v", db)
	}
	if blog, _ := d.Env.Dependency("blog"); blog.Via.Tool != "mariadb" || blog.Reset != nil {
		t.Errorf("blog: %+v", blog)
	}
	if len(d.Secrets) != 0 {
		t.Error("a container's password was read")
	}
	if err := d.Env.Validate(); err != nil {
		t.Error(err)
	}
}

func TestDiscoverEngineLimit(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if e := askEngine(ctx, engineRef{"tcp://127.0.0.1:1", "x"}); e.OK || !e.timedOut {
		t.Errorf("got %+v", e)
	}
}

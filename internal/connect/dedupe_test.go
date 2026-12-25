package connect

import (
	"context"
	"strings"
	"testing"

	"github.com/dboudreau00/greenroom/internal/config"
)

func TestAlreadyConnectedIsSkipped(t *testing.T) {
	env := &config.Environment{Name: "x", Dependencies: []config.Dependency{
		{Name: "main", Kind: config.KindPostgres, DSN: "postgres://app:${MAIN_PASSWORD}@127.0.0.1:5432/shop"},
		{Name: "site", Kind: config.KindTCP, Address: "127.0.0.1:8080"}}}
	items := []Item{{Address: "postgres://app:other@127.0.0.1:5432/shop?sslmode=disable"}, {Address: "127.0.0.1:8080"}, {Address: "127.0.0.1:8081"}, {Address: "127.0.0.1:8081"}}
	d, err := Build(context.Background(), env, items, Options{AllowChanges: true})
	if err != nil {
		t.Fatal(err)
	}
	if len(d.Added) != 1 || len(d.Env.Dependencies) != 3 || len(d.Secrets) != 0 || len(d.Notes) != 3 {
		t.Fatalf("added %v, %d dependencies, secrets %v, notes %q", d.Added, len(d.Env.Dependencies), d.Secrets, d.Notes)
	}
	if _, err := Build(context.Background(), d.Env, items[:2], Options{}); err == nil || !strings.Contains(err.Error(), "already connected") {
		t.Errorf("nothing new: %v", err)
	}
}

func TestTemplateNamesPerEnvironment(t *testing.T) {
	d := build(t, Options{AllowChanges: true}, Item{Address: "postgres://a@127.0.0.1/shop"}, Item{Address: "postgres://a@127.0.0.1/" + strings.Repeat("x", 60)})
	d.NameTemplates("acme-demo.eu")
	const suffix = "_acme_demo_eu_golden"
	for i, want := range []string{"shop" + suffix, strings.Repeat("x", 59-len(suffix)) + suffix} {
		dep := d.Env.Dependencies[i]
		if dep.Reset.Template != want || dep.Snapshot.Template != want || len(want) > 59 {
			t.Errorf("%s: %q, want %q", dep.Name, dep.Reset.Template, want)
		}
	}
}

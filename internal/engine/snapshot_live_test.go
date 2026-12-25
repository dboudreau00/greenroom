package engine

import (
	"context"
	"net/url"
	"os"
	"path/filepath"
	"testing"

	"github.com/dboudreau00/greenroom/internal/config"
	"github.com/dboudreau00/greenroom/internal/sqlrun"
)

// TestLiveFailedSnapshotKeepsTheOldOne runs when GREENROOM_TEST_PG_DSN points
// at a server where databases can be created.
func TestLiveFailedSnapshotKeepsTheOldOne(t *testing.T) {
	dsn := os.Getenv("GREENROOM_TEST_PG_DSN")
	if dsn == "" {
		t.Skip("GREENROOM_TEST_PG_DSN not set")
	}
	ctx := context.Background()
	dep := config.Dependency{Name: "db", Kind: config.KindPostgres, DSN: dsn}
	admin, err := sqlrun.Open(&dep, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer admin.Close()
	const db = "greenroom_keep_snapshot"
	const tpl = db + "_golden"
	cleanup := func() {
		admin.Exec(ctx, "ALTER DATABASE "+tpl+" IS_TEMPLATE false", nil)
		pgDropDatabase(ctx, admin, tpl)
		pgDropDatabase(ctx, admin, db)
	}
	cleanup()
	defer cleanup()
	if err := admin.Exec(ctx, "CREATE DATABASE "+db, nil); err != nil {
		t.Fatal(err)
	}
	u, _ := url.Parse(dsn)
	u.Path = "/" + db
	e := emptyEngine(t)
	env := config.Environment{Dependencies: []config.Dependency{{Name: "db", Kind: config.KindPostgres, DSN: u.String(), Reset: &config.Reset{Strategy: "template"}}}}
	if err := config.WriteJSON(filepath.Join(e.ws.EnvironmentsDir, "x", config.EnvironmentFile), env); err != nil {
		t.Fatal(err)
	}
	if err := e.Reload(); err != nil {
		t.Fatal(err)
	}
	if _, err := e.Snapshot(ctx, "x", "db", "t", false); err != nil {
		t.Fatal(err)
	}
	mark := func() string {
		s, _ := admin.Scalar(ctx, "SELECT oid FROM pg_database WHERE datname = "+pgLiteral(tpl))
		return s
	}
	first := mark()
	// Make the copy fail: the source database is renamed away.
	pgTerminate(ctx, admin, db)
	if err := admin.Exec(ctx, "ALTER DATABASE "+db+" RENAME TO "+db+"_gone", nil); err != nil {
		t.Fatal(err)
	}
	_, err = e.Snapshot(ctx, "x", "db", "t", false)
	pgTerminate(ctx, admin, db+"_gone")
	if rerr := admin.Exec(ctx, "ALTER DATABASE "+db+"_gone RENAME TO "+db, nil); rerr != nil {
		t.Fatal(rerr)
	}
	if err == nil {
		t.Fatal("the snapshot of a missing database succeeded")
	}
	if first == "" || mark() != first {
		t.Errorf("the previous snapshot was %q and is now %q", first, mark())
	}
	if _, err := e.Snapshot(ctx, "x", "db", "t", false); err != nil || mark() == first {
		t.Errorf("a later snapshot did not replace it: %v", err)
	}
}

package config

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestSecrets(t *testing.T) {
	dir := t.TempDir()
	os.WriteFile(filepath.Join(dir, ".gitignore"), []byte("*.log"), 0o644)
	if err := WriteSecrets(dir, map[string]string{"DB_PASSWORD": "p%40ss", "A": "x=y"}); err != nil {
		t.Fatal(err)
	}
	if err := WriteSecrets(dir, map[string]string{"SECOND": "2"}); err != nil {
		t.Fatal(err)
	}
	got, err := ReadSecrets(dir)
	if err != nil || len(got) != 3 || got["DB_PASSWORD"] != "p%40ss" || got["A"] != "x=y" || got["SECOND"] != "2" {
		t.Fatalf("%v %v", got, err)
	}
	if b, _ := os.ReadFile(filepath.Join(dir, ".gitignore")); string(b) != "*.log\nsecrets.env\n" {
		t.Errorf(".gitignore: %q", b)
	}
	if b, _ := os.ReadFile(filepath.Join(dir, SecretsFile)); strings.Count(string(b), "# Keep this file") != 1 {
		t.Errorf("header: %q", b)
	}
	if err := WriteSecrets(dir, map[string]string{"X": "a\nY=b"}); err == nil {
		t.Error("a value with a line break was stored")
	}

	t.Setenv("DB_PASSWORD", "from-the-process")
	t.Setenv("ONLY_PROCESS", "h")
	env, err := ParseEnvironment(dir, []byte(`{"name":"x","dependencies":[{"name":"db","kind":"postgres","dsn":"postgres://a:${DB_PASSWORD}@${ONLY_PROCESS}/d"}]}`), got)
	if err != nil {
		t.Fatal(err)
	}
	if env.Dependencies[0].DSN != "postgres://a:p%40ss@h/d" {
		t.Errorf("dsn %s", env.Dependencies[0].DSN)
	}
}

func TestBadSecretsFileDoesNotEchoIt(t *testing.T) {
	dir := t.TempDir()
	os.WriteFile(filepath.Join(dir, SecretsFile), []byte("OK=1\nhunter2\n"), 0o600)
	os.WriteFile(filepath.Join(dir, EnvironmentFile), []byte(`{"dependencies":[{"name":"a","kind":"tcp","address":"h:1"}]}`), 0o644)
	_, err := LoadEnvironment(dir)
	if err == nil || strings.Contains(err.Error(), "hunter2") || !strings.Contains(err.Error(), "line 2") {
		t.Errorf("got %v", err)
	}
}

package connect

import (
	"strings"
	"testing"

	"github.com/dboudreau00/greenroom/internal/config"
)

func TestParseAddress(t *testing.T) {
	for _, c := range []struct {
		in, kind, host string
		port           int
		user, db, pw   string
	}{
		{"postgres://app:p%40ss@db.example.com/shop?sslmode=require", config.KindPostgres, "db.example.com", 5432, "app", "shop", "p@ss"},
		{" 'postgresql://app@10.0.0.4:5433/shop' ", config.KindPostgres, "10.0.0.4", 5433, "app", "shop", ""},
		{"jdbc:postgresql://h:5432/shop?user=app&password=pw", config.KindPostgres, "h", 5432, "app", "shop", "pw"},
		{"host=h port=5444 user=app password=pw dbname=shop", config.KindPostgres, "h", 5444, "app", "shop", "pw"},
		{"mysql://root:pw@h/crm", config.KindMySQL, "h", 3306, "root", "crm", "pw"},
		{"mariadb://root@h:3307/crm", config.KindMySQL, "h", 3307, "root", "crm", ""},
		{"root:pw@tcp(h:3306)/crm", config.KindMySQL, "h", 3306, "root", "crm", "pw"},
		{"https://demo.example.com/login", config.KindHTTP, "demo.example.com", 443, "", "", ""},
		{"127.0.0.1:6379", config.KindTCP, "127.0.0.1", 6379, "", "", ""},
	} {
		a, err := parseAddress(c.in)
		if err != nil {
			t.Errorf("%s: %v", c.in, err)
			continue
		}
		if a.kind != c.kind || a.host != c.host || a.port != c.port || a.sql.User != c.user || a.sql.Database != c.db || a.sql.Password != c.pw {
			t.Errorf("%s: got %+v", c.in, a)
		}
	}
	for in, want := range map[string]address{
		"ssh ec2-user@bastion -p 2222 -i ~/.ssh/k": {kind: config.TargetSSH, host: "bastion", user: "ec2-user", port: 2222, identity: "~/.ssh/k"},
		"ssh -l me host":        {kind: config.TargetSSH, host: "host", user: "me"},
		"ssh://me@host:22":      {kind: config.TargetSSH, host: "host", user: "me", port: 22},
		"ec2-user@bastion.test": {kind: config.TargetSSH, host: "bastion.test", user: "ec2-user"},
	} {
		if a, err := parseAddress(in); err != nil || a != want {
			t.Errorf("%s: got %+v, %v", in, a, err)
		}
	}
}

func TestParseAddressRefuses(t *testing.T) {
	for _, in := range []string{"", "hello there", "ftp://h/x", "h:99999", "h:port", "postgres://", "ssh -oProxyCommand=calc h", "ssh://-oProxyCommand=calc/",
		"-x@host", "me@-host", "C:\\temp\\x", "/etc/passwd", "https://user:s3cret@h/", "postgres://u:s3cret%zz@h/db", "postgres://u:s3cret@-h/db", "a\nb:1"} {
		_, err := parseAddress(in)
		if err == nil {
			t.Errorf("%q was accepted", in)
		} else if strings.Contains(err.Error(), "s3cret") {
			t.Errorf("%q: the error repeats the password: %v", in, err)
		}
	}
}

func TestDatabaseImage(t *testing.T) {
	for image, want := range map[string]string{
		"postgres:16-alpine": "postgres/psql", "docker.io/library/postgres": "postgres/psql", "pgvector/pgvector:pg16": "postgres/psql",
		"localhost:5000/postgres@sha256:abc": "postgres/psql", "mysql:8.4": "mysql/mysql", "mariadb:11": "mysql/mariadb",
		"postgrest/postgrest": "/", "bitnami/postgresql": "/", "bitnami/mysql": "/", "prom/mysqld-exporter": "/", "nginx:alpine": "/", "": "/",
	} {
		k, tool := databaseImage(image)
		if k+"/"+tool != want {
			t.Errorf("%s: %s/%s, want %s", image, k, tool, want)
		}
	}
}

package desktop

import (
	"strings"
	"testing"
)

// FuzzSavedFiles feeds the readers of other tools' files anything: they
// must not panic, and what they return must be usable as a connection.
func FuzzSavedFiles(f *testing.F) {
	f.Add([]byte(`<data><value struct-name="db.mgmt.Connection"><value key="name">a</value><value type="dict" key="parameterValues"><value key="hostName">h</value></value></value></data>`))
	f.Add([]byte(`{"connections":{"a":{"provider":"postgresql","name":"n","configuration":{"host":"h","port":"5432"}}}}`))
	f.Add([]byte("h:5432:db:user:pw\n*:*:*:u:p\nh\\:1:d:u:p\\\\\n"))
	f.Add([]byte("Host a b\n  HostName x\n  Port 22\nHost=c\nMatch all\n"))
	f.Fuzz(func(t *testing.T, b []byte) {
		for _, s := range finish(append(append(parseWorkbench(b), parseDBeaver(b)...), parsePgpass(b)...)) {
			if s.ID == "" || s.Host == "" || (s.Kind != Postgres && s.Kind != MySQL) {
				t.Fatalf("unusable saved connection %+v", s)
			}
		}
		for _, h := range parseSSHConfig(b) {
			if h.Alias == "" || strings.ContainsAny(h.Alias, " \t*?!") {
				t.Fatalf("unusable ssh host %+v", h)
			}
		}
	})
}

// FuzzLaunch builds every launch for arbitrary connection values: anything
// that passes the check must not put an option-like or separator-carrying
// value on a command line.
func FuzzLaunch(f *testing.F) {
	f.Add("h", "u", "d", "c", "wsl://U")
	f.Add("-oProxyCommand=x", "a|b", "--x", "--privileged", "ssh://-x")
	f.Fuzz(func(t *testing.T, host, user, db, container, engine string) {
		for _, c := range []Conn{
			{Kind: Postgres, Label: "l", Host: host, User: user, Database: db, Password: "s3cretValue"},
			{Kind: MySQL, Label: "l", Host: host, User: user, Database: db, Password: "s3cretValue"},
			{Kind: SSH, Host: host, User: user, IdentityFile: db},
			{Kind: Docker, Container: container, Engine: engine, SQL: Postgres},
			{Kind: Kubernetes, Context: user, Namespace: db, Resource: container},
		} {
			if c.check() != nil {
				continue
			}
			for id, l := range launches(c) {
				for i, a := range l.Argv[1:] {
					if strings.Contains(a, "s3cretValue") {
						t.Fatalf("%s: password in the arguments", id)
					}
					// A value of ours follows its flag; one that starts a
					// new option would be read as that option.
					for _, v := range []string{c.Host, c.User, c.Database, c.Container, c.Resource, c.Context, c.Namespace, c.IdentityFile} {
						if v != "" && a == v && strings.HasPrefix(v, "-") {
							t.Fatalf("%s: argument %d is the option-like value %q", id, i+1, v)
						}
					}
				}
			}
		}
	})
}

package connect

import (
	"encoding/json"
	"strings"
	"testing"

	"github.com/dboudreau00/greenroom/internal/config"
)

// FuzzParseAddress checks that pasted text never panics, that an error
// never repeats what was pasted, and that whatever is accepted becomes an
// environment that loads again with its password kept out of the file.
func FuzzParseAddress(f *testing.F) {
	for _, s := range []string{"postgres://app:pw@h:5432/db?sslmode=require", "mysql://root@h/crm", "jdbc:postgresql://h/db?user=a&password=b",
		"host=h user=a password=b dbname=c", "a:b@tcp(h:3306)/d", "https://h/x?y=1", "h:80", "ssh -p 22 -i k u@h", "u@h", "ssh://u@h:2222", "[::1]:80", "postgres://u:p%zz@h/d", "${X}:1"} {
		f.Add(s)
	}
	f.Fuzz(func(t *testing.T, text string) {
		a, err := parseAddress(text)
		if err != nil {
			if len(text) > 12 && strings.Contains(err.Error(), text) {
				t.Fatalf("the error repeats the input: %v", err)
			}
			return
		}
		if a.host == "" || strings.HasPrefix(a.host, "-") || a.port < 0 || a.port > 65535 {
			t.Fatalf("accepted %q as host %q port %d", text, a.host, a.port)
		}
		if strings.HasPrefix(a.user, "-") || strings.HasPrefix(a.identity, "-") {
			t.Fatalf("accepted %q with an option-like user or key", text)
		}
		if a.kind != config.KindPostgres && a.kind != config.KindMySQL {
			return
		}
		d := &Draft{Env: &config.Environment{Name: "x", Targets: map[string]config.Target{}}, Secrets: map[string]string{}, names: map[string]bool{}, databases: map[string]string{}}
		d.sql(a, "")
		b, err := json.Marshal(d.Env)
		if err != nil {
			t.Fatal(err)
		}
		if a.sql.Password != "" && len(a.sql.Password) > 3 && strings.Contains(string(b), `:`+a.sql.Password+`@`) {
			t.Fatalf("the password of %q is in the environment file", text)
		}
		if _, err := config.ParseEnvironment(t.TempDir(), b, d.Secrets); err != nil {
			t.Fatalf("%q became an environment that does not load: %v", text, err)
		}
	})
}

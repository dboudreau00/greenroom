package desktop

import (
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
)

// Tool is an installed program.
type Tool struct {
	ID    string   `json:"id"`
	Name  string   `json:"name"`
	Group string   `json:"group"`
	Path  string   `json:"path"`
	Opens []string `json:"opens"`
}

type action struct {
	id    string
	label string
	kind  string
	note  string
	when  func(Conn) bool
	build func(path string, c Conn) Launch
}

type tool struct {
	id, name, group string
	// bins are looked up on PATH, places are globs with %VAR% expanded,
	// appPath is the Windows "App Paths" name an installer registers.
	bins    []string
	appPath string
	windows []string
	mac     []string
	linux   []string
	only    string
	actions []action
	// located names the program when it is part of the system.
	located func() string
}

const (
	asksPassword = "asks for the password"
	justOpens    = "opens the app only"
)

func justOpen(kinds ...string) []action {
	var out []action
	for _, k := range kinds {
		out = append(out, action{id: "app", kind: k, note: justOpens, build: func(p string, _ Conn) Launch { return Launch{Argv: []string{p}} }})
	}
	return out
}

func isWSL(c Conn) bool    { return strings.HasPrefix(c.Engine, "wsl://") }
func notWSL(c Conn) bool   { return !isWSL(c) }
func isSQL(c Conn) bool    { return c.SQL != "" && !isWSL(c) }
func isWSLSQL(c Conn) bool { return c.SQL != "" && isWSL(c) }

func catalog() []tool {
	dbs := []string{Postgres, MySQL}
	return []tool{
		{id: "mysql-workbench", name: "MySQL Workbench", group: "Databases", bins: []string{"mysql-workbench"}, appPath: "MySQLWorkbench.exe",
			windows: []string{`%ProgramFiles%\MySQL\MySQL Workbench*\MySQLWorkbench.exe`, `%ProgramFiles(x86)%\MySQL\MySQL Workbench*\MySQLWorkbench.exe`},
			mac:     []string{"/Applications/MySQLWorkbench.app/Contents/MacOS/MySQLWorkbench"},
			actions: []action{{id: "open", kind: MySQL, note: asksPassword, build: func(p string, c Conn) Launch {
				user := c.User
				if user == "" {
					user = "root"
				}
				return Launch{Argv: []string{p, "--query", user + "@" + c.Host + ":" + c.port(3306)}}
			}}}},
		{id: "dbeaver", name: "DBeaver", group: "Databases", bins: []string{"dbeaver", "dbeaver-ce"}, appPath: "dbeaver.exe",
			windows: []string{`%ProgramFiles%\DBeaver*\dbeaver.exe`, `%LOCALAPPDATA%\DBeaver*\dbeaver.exe`, `%LOCALAPPDATA%\Programs\DBeaver*\dbeaver.exe`},
			mac:     []string{"/Applications/DBeaver*.app/Contents/MacOS/dbeaver"},
			linux:   []string{"/usr/share/dbeaver-ce/dbeaver", "/snap/bin/dbeaver-ce"},
			actions: []action{
				{id: "open", kind: Postgres, note: asksPassword, build: func(p string, c Conn) Launch { return dbeaver(p, c, "postgres-jdbc", 5432) }},
				{id: "open", kind: MySQL, note: asksPassword, build: func(p string, c Conn) Launch {
					if c.MariaDB {
						return dbeaver(p, c, "mariaDB", 3306)
					}
					return dbeaver(p, c, "mysql8", 3306)
				}}}},
		{id: "heidisql", name: "HeidiSQL", group: "Databases", bins: []string{"heidisql"}, appPath: "heidisql.exe",
			windows: []string{`%ProgramFiles%\HeidiSQL\heidisql.exe`, `%ProgramFiles(x86)%\HeidiSQL\heidisql.exe`, `%LOCALAPPDATA%\Programs\HeidiSQL\heidisql.exe`},
			actions: []action{
				{id: "open", kind: Postgres, note: asksPassword, build: func(p string, c Conn) Launch { return heidi(p, c, "8", 5432) }},
				{id: "open", kind: MySQL, note: asksPassword, build: func(p string, c Conn) Launch { return heidi(p, c, "0", 3306) }}}},
		{id: "tableplus", name: "TablePlus", group: "Databases", appPath: "TablePlus.exe",
			windows: []string{`%ProgramFiles%\TablePlus\TablePlus.exe`, `%LOCALAPPDATA%\Programs\TablePlus\TablePlus.exe`},
			mac:     []string{"/Applications/TablePlus.app"},
			actions: []action{
				{id: "open", kind: Postgres, note: tablePlusNote(), build: func(p string, c Conn) Launch { return tablePlus(p, c, "postgresql", 5432) }},
				{id: "open", kind: MySQL, note: tablePlusNote(), build: func(p string, c Conn) Launch { return tablePlus(p, c, "mysql", 3306) }}}},
		{id: "pgadmin", name: "pgAdmin 4", group: "Databases", bins: []string{"pgadmin4"}, appPath: "pgAdmin4.exe",
			windows: []string{`%ProgramFiles%\pgAdmin 4\runtime\pgAdmin4.exe`, `%ProgramFiles%\PostgreSQL\*\pgAdmin 4\runtime\pgAdmin4.exe`, `%LOCALAPPDATA%\Programs\pgAdmin 4\runtime\pgAdmin4.exe`},
			mac:     []string{"/Applications/pgAdmin 4.app/Contents/MacOS/pgAdmin 4"}, linux: []string{"/usr/pgadmin4/bin/pgadmin4"},
			actions: justOpen(Postgres)},
		{id: "datagrip", name: "DataGrip", group: "Databases", bins: []string{"datagrip"},
			windows: []string{`%ProgramFiles%\JetBrains\DataGrip*\bin\datagrip64.exe`, `%LOCALAPPDATA%\Programs\DataGrip*\bin\datagrip64.exe`},
			mac:     []string{"/Applications/DataGrip.app/Contents/MacOS/datagrip"},
			actions: justOpen(dbs...)},
		{id: "beekeeper", name: "Beekeeper Studio", group: "Databases", bins: []string{"beekeeper-studio"},
			windows: []string{`%LOCALAPPDATA%\Programs\beekeeper-studio\Beekeeper Studio.exe`, `%ProgramFiles%\Beekeeper Studio\Beekeeper Studio.exe`},
			mac:     []string{"/Applications/Beekeeper Studio.app/Contents/MacOS/Beekeeper Studio"},
			actions: justOpen(dbs...)},
		{id: "psql", name: "psql", group: "Databases", bins: []string{"psql"}, windows: []string{`%ProgramFiles%\PostgreSQL\*\bin\psql.exe`},
			mac: []string{"/opt/homebrew/opt/libpq/bin/psql", "/Applications/Postgres.app/Contents/Versions/latest/bin/psql"},
			actions: []action{{id: "open", kind: Postgres, build: func(p string, c Conn) Launch {
				l := Launch{Argv: []string{p, "-h", c.Host, "-p", c.port(5432)}, Console: true}
				if c.User != "" {
					l.Argv = append(l.Argv, "-U", c.User)
				}
				if c.Database != "" {
					l.Argv = append(l.Argv, "-d", c.Database)
				}
				if c.Password != "" {
					l.Env = append(l.Env, "PGPASSWORD="+c.Password)
				}
				if c.SSLMode != "" {
					l.Env = append(l.Env, "PGSSLMODE="+c.SSLMode)
				}
				return l
			}}}},
		{id: "mysql", name: "mysql", group: "Databases", bins: []string{"mysql", "mariadb"}, windows: []string{`%ProgramFiles%\MySQL\MySQL Server *\bin\mysql.exe`, `%ProgramFiles%\MariaDB *\bin\mysql.exe`},
			mac: []string{"/opt/homebrew/opt/mysql-client/bin/mysql"},
			actions: []action{{id: "open", kind: MySQL, build: func(p string, c Conn) Launch {
				l := Launch{Argv: []string{p, "--protocol=tcp", "-h", c.Host, "-P", c.port(3306)}, Console: true}
				if c.User != "" {
					l.Argv = append(l.Argv, "-u", c.User)
				}
				if c.Database != "" {
					l.Argv = append(l.Argv, "-D", c.Database)
				}
				if c.Password != "" {
					l.Env = append(l.Env, "MYSQL_PWD="+c.Password)
				}
				return l
			}}}},
		{id: "docker", name: "Docker CLI", group: "Containers", bins: []string{"docker"}, windows: []string{`%ProgramFiles%\Docker\Docker\resources\bin\docker.exe`},
			actions: []action{
				{id: "sql", label: "SQL prompt in the container", kind: Docker, when: isSQL, build: func(p string, c Conn) Launch { return dockerExec([]string{p}, c, sqlPrompt(c)...) }},
				{id: "shell", label: "Shell in the container", kind: Docker, when: notWSL, build: func(p string, c Conn) Launch { return dockerExec([]string{p}, c, "sh") }},
				{id: "logs", label: "Follow the container's log", kind: Docker, when: notWSL, build: func(p string, c Conn) Launch { return dockerLogs([]string{p}, c) }}}},
		{id: "wsl", name: "Docker in WSL", group: "Containers", bins: []string{"wsl"}, only: "windows",
			actions: []action{
				{id: "sql", label: "SQL prompt in the container", kind: Docker, when: isWSLSQL, build: func(p string, c Conn) Launch { return dockerExec(viaWSL(p, c), c, sqlPrompt(c)...) }},
				{id: "shell", label: "Shell in the container", kind: Docker, when: isWSL, build: func(p string, c Conn) Launch { return dockerExec(viaWSL(p, c), c, "sh") }},
				{id: "logs", label: "Follow the container's log", kind: Docker, when: isWSL, build: func(p string, c Conn) Launch { return dockerLogs(viaWSL(p, c), c) }}}},
		{id: "docker-desktop", name: "Docker Desktop", group: "Containers", windows: []string{`%ProgramFiles%\Docker\Docker\Docker Desktop.exe`}, mac: []string{"/Applications/Docker.app/Contents/MacOS/Docker Desktop"},
			actions: []action{{id: "app", kind: Docker, note: justOpens, when: notWSL, build: func(p string, _ Conn) Launch { return Launch{Argv: []string{p}} }}}},
		{id: "kubectl", name: "kubectl", group: "Kubernetes", bins: []string{"kubectl"},
			actions: []action{
				{id: "shell", label: "Shell in a pod", kind: Kubernetes, build: func(p string, c Conn) Launch {
					return Launch{Argv: append(kubectl(p, c), "exec", "-it", c.Resource, "--", "sh"), Console: true}
				}},
				{id: "logs", label: "Follow the logs", kind: Kubernetes, build: func(p string, c Conn) Launch {
					return Launch{Argv: append(kubectl(p, c), "logs", "-f", "--tail=200", c.Resource), Console: true}
				}}}},
		{id: "k9s", name: "k9s", group: "Kubernetes", bins: []string{"k9s"},
			actions: []action{{id: "open", kind: Kubernetes, build: func(p string, c Conn) Launch {
				l := Launch{Argv: []string{p}, Console: true}
				if c.Context != "" {
					l.Argv = append(l.Argv, "--context", c.Context)
				}
				if c.Namespace != "" {
					l.Argv = append(l.Argv, "--namespace", c.Namespace)
				}
				return l
			}}}},
		{id: "lens", name: "Lens", group: "Kubernetes", windows: []string{`%LOCALAPPDATA%\Programs\Lens\Lens.exe`, `%ProgramFiles%\Lens\Lens.exe`}, mac: []string{"/Applications/Lens.app/Contents/MacOS/Lens"}, actions: justOpen(Kubernetes)},
		{id: "aws", name: "AWS CLI", group: "Remote", bins: []string{"aws"}, windows: []string{`%ProgramFiles%\Amazon\AWSCLIV2\aws.exe`},
			actions: []action{{id: "session", label: "Session Manager shell", kind: EC2, note: "needs the Session Manager plugin", build: func(p string, c Conn) Launch {
				l := Launch{Argv: []string{p, "ssm", "start-session", "--target", c.InstanceID}, Console: true}
				if c.Region != "" {
					l.Argv = append(l.Argv, "--region", c.Region)
				}
				if c.Profile != "" {
					l.Argv = append(l.Argv, "--profile", c.Profile)
				}
				return l
			}}}},
		{id: "ssh", name: "SSH", group: "Remote", bins: []string{"ssh"},
			actions: []action{{id: "open", label: "SSH session", kind: SSH, build: func(p string, c Conn) Launch {
				l := Launch{Argv: []string{p}, Console: true}
				if c.Port != 0 {
					l.Argv = append(l.Argv, "-p", c.port(22))
				}
				if c.IdentityFile != "" {
					l.Argv = append(l.Argv, "-i", c.IdentityFile)
				}
				if c.User != "" {
					l.Argv = append(l.Argv, "-l", c.User)
				}
				l.Argv = append(l.Argv, c.Host)
				return l
			}}}},
		{id: "putty", name: "PuTTY", group: "Remote", bins: []string{"putty"}, appPath: "putty.exe", windows: []string{`%ProgramFiles%\PuTTY\putty.exe`, `%ProgramFiles(x86)%\PuTTY\putty.exe`},
			actions: []action{{id: "open", kind: SSH, build: func(p string, c Conn) Launch {
				l := Launch{Argv: []string{p, "-ssh", "-P", c.port(22)}}
				if c.User != "" {
					l.Argv = append(l.Argv, "-l", c.User)
				}
				l.Argv = append(l.Argv, c.Host)
				return l
			}}}},
		{id: "winscp", name: "WinSCP", group: "Remote", appPath: "WinSCP.exe", windows: []string{`%ProgramFiles(x86)%\WinSCP\WinSCP.exe`, `%LOCALAPPDATA%\Programs\WinSCP\WinSCP.exe`},
			actions: []action{{id: "open", label: "WinSCP file transfer", kind: SSH, build: func(p string, c Conn) Launch {
				u := url.URL{Scheme: "sftp", Host: c.Host + ":" + c.port(22), Path: "/"}
				if c.User != "" {
					u.User = url.User(c.User)
				}
				return Launch{Argv: []string{p, u.String()}}
			}}}},
		{id: "vscode", name: "VS Code", group: "Files", windows: []string{`%LOCALAPPDATA%\Programs\Microsoft VS Code\Code.exe`, `%ProgramFiles%\Microsoft VS Code\Code.exe`},
			mac: []string{"/Applications/Visual Studio Code.app/Contents/MacOS/Electron"}, linux: []string{"/usr/bin/code", "/snap/bin/code"},
			actions: []action{{id: "open", kind: Folder, build: openDir}}},
		{id: "browser", name: "Browser", group: "Files", located: func() string { return browser()[0] },
			actions: []action{{id: "open", kind: Web, build: func(_ string, c Conn) Launch { return Launch{Argv: append(browser(), c.URL)} }}}},
		{id: "files", name: fileManagerName(), group: "Files", windows: []string{`%SystemRoot%\explorer.exe`}, mac: []string{"/usr/bin/open"}, linux: []string{"/usr/bin/xdg-open"},
			actions: []action{{id: "open", kind: Folder, build: openDir}}},
	}
}

func fileManagerName() string {
	switch runtime.GOOS {
	case "windows":
		return "File Explorer"
	case "darwin":
		return "Finder"
	}
	return "File manager"
}

func openDir(p string, c Conn) Launch { return Launch{Argv: []string{p, c.Dir}} }

func dbeaver(p string, c Conn, driver string, port int) Launch {
	parts := []string{"driver=" + driver, "host=" + c.Host, "port=" + c.port(port)}
	if c.Database != "" {
		parts = append(parts, "database="+c.Database)
	}
	if c.User != "" {
		parts = append(parts, "user="+c.User)
	}
	parts = append(parts, "name="+strings.Map(func(r rune) rune {
		if r == '|' || r == '=' || r == '"' || r < ' ' {
			return ' '
		}
		return r
	}, c.Label), "create=true", "save=false", "openConsole=true")
	return Launch{Argv: []string{p, "-con", strings.Join(parts, "|")}}
}

func heidi(p string, c Conn, netType string, port int) Launch {
	l := Launch{Argv: []string{p, "--nettype=" + netType, "--host=" + c.Host, "--port=" + c.port(port)}}
	if c.User != "" {
		l.Argv = append(l.Argv, "--user="+c.User)
	}
	if c.Database != "" {
		l.Argv = append(l.Argv, "--databases="+c.Database)
	}
	return l
}

func tablePlusNote() string {
	if runtime.GOOS == "darwin" {
		return asksPassword
	}
	return justOpens
}

// tablePlus documents opening a URL on macOS only.
func tablePlus(p string, c Conn, scheme string, port int) Launch {
	if runtime.GOOS != "darwin" {
		return Launch{Argv: []string{p}}
	}
	u := url.URL{Scheme: scheme, Host: c.Host + ":" + c.port(port), Path: "/" + c.Database, RawQuery: url.Values{"name": {c.Label}}.Encode()}
	if c.User != "" {
		u.User = url.User(c.User)
	}
	return Launch{Argv: []string{"/usr/bin/open", "-a", p, u.String()}}
}

func viaWSL(p string, c Conn) []string {
	return []string{p, "-d", strings.TrimPrefix(c.Engine, "wsl://"), "--exec", "docker"}
}

func dockerExec(docker []string, c Conn, argv ...string) Launch {
	args := append(dockerHost(docker, c), "exec", "-it", c.Container)
	return Launch{Argv: append(args, argv...), Console: true}
}

func dockerLogs(docker []string, c Conn) Launch {
	return Launch{Argv: append(dockerHost(docker, c), "logs", "--tail", "200", "-f", c.Container), Console: true}
}

func dockerHost(docker []string, c Conn) []string {
	if c.Engine == "" || isWSL(c) {
		return docker
	}
	return append(docker, "-H", c.Engine)
}

// sqlPrompt uses the variables of the official images inside the container,
// so no credential leaves it.
func sqlPrompt(c Conn) []string {
	if c.SQL == MySQL {
		return []string{"sh", "-c", `export MYSQL_PWD="${MYSQL_ROOT_PASSWORD:-$MARIADB_ROOT_PASSWORD}"; exec $(command -v mysql || command -v mariadb) -uroot -D "${MYSQL_DATABASE:-$MARIADB_DATABASE}"`}
	}
	return []string{"sh", "-c", `exec psql -U "${POSTGRES_USER:-postgres}" -d "${POSTGRES_DB:-${POSTGRES_USER:-postgres}}"`}
}

func kubectl(p string, c Conn) []string {
	args := []string{p}
	if c.Context != "" {
		args = append(args, "--context", c.Context)
	}
	if c.Namespace != "" {
		args = append(args, "-n", c.Namespace)
	}
	return args
}

// ---- finding ----

func (t tool) find() string {
	if t.only != "" && t.only != runtime.GOOS {
		return ""
	}
	if t.located != nil {
		return t.located()
	}
	for _, b := range t.bins {
		if p, err := exec.LookPath(b); err == nil && filepath.IsAbs(p) && !isScript(p) {
			return p
		}
	}
	if t.appPath != "" {
		if p := appPath(t.appPath); isFile(p) {
			return p
		}
	}
	places := t.linux
	switch runtime.GOOS {
	case "windows":
		places = t.windows
	case "darwin":
		places = t.mac
	}
	for _, g := range places {
		g = expandPercent(g)
		if g == "" {
			continue
		}
		// The last match is the newest version of a versioned folder.
		if m, _ := filepath.Glob(g); len(m) > 0 {
			if p := m[len(m)-1]; isFile(p) || strings.HasSuffix(p, ".app") {
				return p
			}
		}
	}
	return ""
}

// isScript skips batch wrappers: starting one goes through cmd.exe, which
// parses the arguments again.
func isScript(p string) bool {
	switch strings.ToLower(filepath.Ext(p)) {
	case ".cmd", ".bat", ".ps1":
		return true
	}
	return false
}

func isFile(p string) bool {
	if p == "" {
		return false
	}
	st, err := os.Stat(p)
	return err == nil && !st.IsDir()
}

// expandPercent fills %VAR%; an unset variable makes the place unusable.
func expandPercent(s string) string {
	for {
		i := strings.IndexByte(s, '%')
		if i < 0 {
			return s
		}
		j := strings.IndexByte(s[i+1:], '%')
		if j < 0 {
			return s
		}
		v := os.Getenv(s[i+1 : i+1+j])
		if v == "" {
			return ""
		}
		s = s[:i] + v + s[i+2+j:]
	}
}

// Tools lists the installed tools Greenroom can open, and the names of the
// ones it looked for and did not find.
func Tools() (out []Tool, missing []string) {
	out, missing = []Tool{}, []string{}
	for _, t := range catalog() {
		p := t.find()
		if p == "" {
			if t.only == "" || t.only == runtime.GOOS {
				missing = append(missing, t.name)
			}
			continue
		}
		info := Tool{ID: t.id, Name: t.name, Group: t.group, Path: p}
		seen := map[string]bool{}
		for _, a := range t.actions {
			if !seen[a.kind] {
				seen[a.kind] = true
				info.Opens = append(info.Opens, a.kind)
			}
		}
		out = append(out, info)
	}
	return out, missing
}

func (t tool) option(a action) Option {
	label := t.name
	if a.label != "" {
		label = a.label
	}
	return Option{ID: t.id + "." + a.id, Tool: t.name, Label: label, Note: a.note}
}

func (a action) fits(c Conn) bool { return a.kind == c.Kind && (a.when == nil || a.when(c)) }

// Options lists the installed ways to open any of conns.
func Options(conns []Conn) []Option {
	out := []Option{}
	seen := map[string]bool{}
	for _, t := range catalog() {
		path := ""
		for _, a := range t.actions {
			for _, c := range conns {
				o := t.option(a)
				if seen[o.ID] || !a.fits(c) || c.check() != nil {
					continue
				}
				if path == "" {
					if path = t.find(); path == "" {
						break
					}
				}
				seen[o.ID] = true
				out = append(out, o)
			}
		}
	}
	return out
}

// Plan builds the program to start for an option id such as "psql.open",
// or for a bare tool id such as "psql".
func Plan(id string, conns []Conn) (Launch, Option, error) {
	for _, t := range catalog() {
		for _, a := range t.actions {
			o := t.option(a)
			if o.ID != id && t.id != id {
				continue
			}
			for _, c := range conns {
				if !a.fits(c) {
					continue
				}
				if err := c.check(); err != nil {
					return Launch{}, o, err
				}
				p := t.find()
				if p == "" {
					return Launch{}, o, ErrNoTool
				}
				return a.build(p, c), o, nil
			}
		}
	}
	return Launch{}, Option{}, ErrNoTool
}

package desktop

import (
	"bufio"
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"encoding/xml"
	"os"
	"path/filepath"
	"runtime"
	"sort"
	"strconv"
	"strings"
)

// Saved is a connection someone saved in a desktop tool, without its
// password.
type Saved struct {
	ID       string `json:"id"`
	Tool     string `json:"tool"`
	Name     string `json:"name"`
	Kind     string `json:"kind"`
	Host     string `json:"host"`
	Port     int    `json:"port,omitempty"`
	User     string `json:"user,omitempty"`
	Database string `json:"database,omitempty"`
	// Tunnel marks a connection the tool makes through SSH.
	Tunnel bool `json:"tunnel,omitempty"`
	// OwnPassword marks one whose password the driver finds by itself.
	OwnPassword bool `json:"ownPassword,omitempty"`
}

// SSHHost is a named host of ~/.ssh/config.
type SSHHost struct {
	Alias string `json:"alias"`
	Host  string `json:"host,omitempty"`
	User  string `json:"user,omitempty"`
	Port  int    `json:"port,omitempty"`
}

func home(parts ...string) string {
	h, err := os.UserHomeDir()
	if err != nil {
		return ""
	}
	return filepath.Join(append([]string{h}, parts...)...)
}

// SavedConnections reads what MySQL Workbench, DBeaver, HeidiSQL and the
// Postgres password file already know. A file that is missing or does not
// parse is skipped.
func SavedConnections() []Saved {
	appData := os.Getenv("APPDATA")
	var workbench, dbeaver, pgpass string
	switch runtime.GOOS {
	case "windows":
		workbench = filepath.Join(appData, "MySQL", "Workbench", "connections.xml")
		dbeaver = filepath.Join(appData, "DBeaverData")
		pgpass = filepath.Join(appData, "postgresql", "pgpass.conf")
	case "darwin":
		workbench = home("Library", "Application Support", "MySQL", "Workbench", "connections.xml")
		dbeaver = home("Library", "DBeaverData")
		pgpass = home(".pgpass")
	default:
		workbench = home(".mysql", "workbench", "connections.xml")
		dbeaver = home(".local", "share", "DBeaverData")
		pgpass = home(".pgpass")
	}
	if p := os.Getenv("PGPASSFILE"); p != "" {
		pgpass = p
	}
	var out []Saved
	if b, err := os.ReadFile(workbench); err == nil {
		out = append(out, parseWorkbench(b)...)
	}
	files, _ := filepath.Glob(filepath.Join(dbeaver, "workspace*", "*", ".dbeaver", "data-sources*.json"))
	for _, f := range files {
		if b, err := os.ReadFile(f); err == nil {
			out = append(out, parseDBeaver(b)...)
		}
	}
	out = append(out, heidiSaved()...)
	if b, err := os.ReadFile(pgpass); err == nil {
		out = append(out, parsePgpass(b)...)
	}
	return finish(out)
}

func finish(in []Saved) []Saved {
	seen := map[string]bool{}
	out := []Saved{}
	for _, s := range in {
		if s.Host == "" {
			continue
		}
		sum := sha256.Sum256([]byte(strings.Join([]string{s.Tool, s.Name, s.Kind, s.Host, strconv.Itoa(s.Port), s.User, s.Database}, "\x00")))
		s.ID = hex.EncodeToString(sum[:8])
		if !seen[s.ID] {
			seen[s.ID] = true
			out = append(out, s)
		}
	}
	return out
}

type grtValue struct {
	Key    string     `xml:"key,attr"`
	Struct string     `xml:"struct-name,attr"`
	Text   string     `xml:",chardata"`
	Values []grtValue `xml:"value"`
	Links  []struct {
		Key  string `xml:"key,attr"`
		Text string `xml:",chardata"`
	} `xml:"link"`
}

func (v grtValue) get(key string) string {
	for _, k := range v.Values {
		if k.Key == key {
			return strings.TrimSpace(k.Text)
		}
	}
	return ""
}

func parseWorkbench(b []byte) []Saved {
	var root grtValue
	if xml.Unmarshal(b, &root) != nil {
		return nil
	}
	var out []Saved
	var walk func(v grtValue)
	walk = func(v grtValue) {
		if v.Struct != "db.mgmt.Connection" || len(v.Values) == 0 || v.get("name") == "" {
			for _, k := range v.Values {
				walk(k)
			}
			return
		}
		s := Saved{Tool: "MySQL Workbench", Name: v.get("name"), Kind: MySQL}
		for _, p := range v.Values {
			if p.Key == "parameterValues" {
				s.Host, s.User, s.Database = p.get("hostName"), p.get("userName"), p.get("schema")
				s.Port, _ = strconv.Atoi(p.get("port"))
			}
		}
		for _, l := range v.Links {
			if l.Key == "driver" && strings.Contains(l.Text, "sshtun") {
				s.Tunnel = true
			}
		}
		out = append(out, s)
	}
	walk(root)
	return out
}

func parseDBeaver(b []byte) []Saved {
	var doc struct {
		Connections map[string]struct {
			Provider string `json:"provider"`
			Driver   string `json:"driver"`
			Name     string `json:"name"`
			Config   struct {
				Host     string `json:"host"`
				Port     string `json:"port"`
				Database string `json:"database"`
				User     string `json:"user"`
				Handlers map[string]struct {
					Type    string `json:"type"`
					Enabled bool   `json:"enabled"`
				} `json:"handlers"`
			} `json:"configuration"`
		} `json:"connections"`
	}
	if json.Unmarshal(b, &doc) != nil {
		return nil
	}
	var out []Saved
	for _, c := range doc.Connections {
		s := Saved{Tool: "DBeaver", Name: c.Name, Host: c.Config.Host, Database: c.Config.Database, User: c.Config.User}
		switch c.Provider {
		case "postgresql":
			s.Kind = Postgres
		case "mysql", "mariadb":
			s.Kind = MySQL
		default:
			continue
		}
		s.Port, _ = strconv.Atoi(c.Config.Port)
		for name, h := range c.Config.Handlers {
			if h.Enabled && (h.Type == "TUNNEL" || strings.Contains(name, "ssh")) {
				s.Tunnel = true
			}
		}
		out = append(out, s)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Name < out[j].Name })
	return out
}

// heidiSession reads one HeidiSQL session through get, which returns a
// registry value by name.
func heidiSession(name string, get func(string) string) (Saved, bool) {
	s := Saved{Tool: "HeidiSQL", Name: name, Host: get("Host"), User: get("User")}
	s.Port, _ = strconv.Atoi(get("Port"))
	if dbs := get("Databases"); dbs != "" && !strings.Contains(dbs, ";") {
		s.Database = dbs
	}
	switch get("NetType") {
	case "", "0":
		s.Kind = MySQL
	case "2":
		s.Kind, s.Tunnel = MySQL, true
	case "8":
		s.Kind = Postgres
	case "9":
		s.Kind, s.Tunnel = Postgres, true
	default:
		return Saved{}, false
	}
	return s, s.Host != ""
}

func parsePgpass(b []byte) []Saved {
	var out []Saved
	sc := bufio.NewScanner(bytes.NewReader(b))
	for sc.Scan() {
		line := strings.TrimSpace(sc.Text())
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		f := splitPgpass(line)
		if len(f) != 5 || f[0] == "*" || f[3] == "*" {
			continue
		}
		s := Saved{Tool: "pgpass", Kind: Postgres, Host: f[0], User: f[3], OwnPassword: true}
		s.Port, _ = strconv.Atoi(f[1])
		if f[2] != "*" {
			s.Database = f[2]
		}
		s.Name = s.User + "@" + s.Host
		if s.Database != "" {
			s.Name += "/" + s.Database
		}
		out = append(out, s)
	}
	return out
}

func splitPgpass(line string) []string {
	var out []string
	var cur strings.Builder
	for i := 0; i < len(line); i++ {
		switch {
		case line[i] == '\\' && i+1 < len(line):
			i++
			cur.WriteByte(line[i])
		case line[i] == ':':
			out = append(out, cur.String())
			cur.Reset()
		default:
			cur.WriteByte(line[i])
		}
	}
	return append(out, cur.String())
}

// SSHHosts lists the plain host names of ~/.ssh/config.
func SSHHosts() []SSHHost {
	b, err := os.ReadFile(home(".ssh", "config"))
	if err != nil {
		return []SSHHost{}
	}
	return parseSSHConfig(b)
}

func parseSSHConfig(b []byte) []SSHHost {
	out := []SSHHost{}
	var cur []int
	sc := bufio.NewScanner(bytes.NewReader(b))
	for sc.Scan() {
		line := strings.TrimSpace(sc.Text())
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		key, val, ok := strings.Cut(line, " ")
		if k, v, eq := strings.Cut(line, "="); eq && !strings.Contains(strings.TrimSpace(k), " ") {
			key, val, ok = strings.TrimSpace(k), v, true
		}
		if !ok {
			continue
		}
		val = trimQuotes(val)
		switch strings.ToLower(key) {
		case "host":
			cur = nil
			for _, a := range strings.Fields(val) {
				if strings.ContainsAny(a, "*?!") {
					continue
				}
				out = append(out, SSHHost{Alias: a})
				cur = append(cur, len(out)-1)
			}
		case "match":
			cur = nil
		case "hostname":
			for _, i := range cur {
				out[i].Host = val
			}
		case "user":
			for _, i := range cur {
				out[i].User = val
			}
		case "port":
			for _, i := range cur {
				out[i].Port, _ = strconv.Atoi(val)
			}
		}
	}
	return out
}

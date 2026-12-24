// Package connect turns what people have at hand (a connection string, a
// URL, a container, a workload, a saved connection) into the dependencies
// and targets of an environment.
package connect

import (
	"errors"
	"net"
	"net/url"
	"strconv"
	"strings"

	"github.com/dboudreau00/greenroom/internal/config"
	"github.com/dboudreau00/greenroom/internal/sqlrun"
	"github.com/dboudreau00/greenroom/internal/targets"
)

// Item kinds.
const (
	ItemAddress    = "address"
	ItemSaved      = "saved"
	ItemContainer  = "container"
	ItemProject    = "project"
	ItemKubernetes = "kubernetes"
	ItemEC2        = "ec2"
)

// Item is one thing to connect.
type Item struct {
	Kind string `json:"kind"`

	// address: pasted text. saved: the id of a saved connection.
	Address string `json:"address,omitempty"`
	Saved   string `json:"saved,omitempty"`
	// Password goes with a saved connection or an address without one.
	Password string `json:"password,omitempty"`

	// container, project
	Engine    string `json:"engine,omitempty"`
	Container string `json:"container,omitempty"`
	Project   string `json:"project,omitempty"`

	// kubernetes
	Context   string `json:"context,omitempty"`
	Namespace string `json:"namespace,omitempty"`
	Resource  string `json:"resource,omitempty"`

	// ec2
	Profile    string `json:"profile,omitempty"`
	Region     string `json:"region,omitempty"`
	InstanceID string `json:"instanceId,omitempty"`
}

// address is a parsed Item.Address.
type address struct {
	kind string // config kind, or "ssh"
	sql  sqlrun.Info
	tls  string // sslmode or tls value of the DSN

	url  string
	host string
	port int

	user, identity string
}

// ErrAddress is returned for text that is none of the accepted forms. It
// does not repeat the text, which may hold a password.
var ErrAddress = errors.New("not recognised: paste a postgres:// or mysql:// connection string, an http(s) URL, host:port, or ssh user@host")

// parseAddress reads pasted text.
func parseAddress(text string) (address, error) {
	s := strings.Trim(strings.TrimSpace(text), `"'`)
	if s == "" || len(s) > 2048 || strings.ContainsAny(s, "\r\n\x00") {
		return address{}, ErrAddress
	}
	s = strings.TrimPrefix(s, "jdbc:")
	lower := strings.ToLower(s)
	switch {
	case strings.HasPrefix(lower, "postgres://"), strings.HasPrefix(lower, "postgresql://"):
		return sqlURL(config.KindPostgres, s)
	case strings.HasPrefix(lower, "mysql://"), strings.HasPrefix(lower, "mariadb://"):
		return sqlURL(config.KindMySQL, s)
	case strings.HasPrefix(lower, "http://"), strings.HasPrefix(lower, "https://"):
		u, err := url.Parse(s)
		if err != nil || u.Hostname() == "" {
			return address{}, ErrAddress
		}
		if u.User != nil {
			return address{}, errors.New("the URL has a user name in it; add an Authorization header to environment.json instead")
		}
		u.Fragment = ""
		return address{kind: config.KindHTTP, url: u.String(), host: u.Hostname(), port: portOf(u)}, nil
	case strings.HasPrefix(lower, "ssh://"):
		u, err := url.Parse(s)
		if err != nil {
			return address{}, ErrAddress
		}
		port, _ := strconv.Atoi(u.Port())
		return sshAddress(u.Hostname(), u.User.Username(), port, "")
	case strings.HasPrefix(lower, "ssh "):
		return sshCommand(strings.Fields(s)[1:])
	case strings.Contains(s, "@tcp("):
		return sqlDSN(config.KindMySQL, s)
	case strings.Contains(lower, "host=") && !strings.Contains(lower, "://"):
		return sqlDSN(config.KindPostgres, s)
	}
	if strings.ContainsAny(s, " /\\") {
		return address{}, ErrAddress
	}
	if user, host, ok := strings.Cut(s, "@"); ok {
		return sshAddress(host, user, 0, "")
	}
	host, p, err := net.SplitHostPort(s)
	if err != nil {
		return address{}, ErrAddress
	}
	port, err := strconv.Atoi(p)
	if err != nil || port < 1 || port > 65535 || !targets.SafeHost(host) {
		return address{}, ErrAddress
	}
	return address{kind: config.KindTCP, host: host, port: port}, nil
}

func portOf(u *url.URL) int {
	if p, err := strconv.Atoi(u.Port()); err == nil {
		return p
	}
	if u.Scheme == "https" {
		return 443
	}
	return 80
}

// sqlURL also takes the JDBC form, which carries user and password as
// parameters.
func sqlURL(kind, s string) (address, error) {
	u, err := url.Parse(s)
	if err != nil || u.Hostname() == "" {
		return address{}, ErrAddress
	}
	q := u.Query()
	if u.User == nil && q.Get("user") != "" {
		u.User = url.UserPassword(q.Get("user"), q.Get("password"))
	}
	a := address{kind: kind}
	a.sql = sqlrun.Info{Host: u.Hostname(), User: u.User.Username(), Database: strings.TrimPrefix(u.Path, "/")}
	a.sql.Password, _ = u.User.Password()
	a.sql.Port, _ = strconv.Atoi(u.Port())
	a.tls = q.Get("sslmode")
	if kind == config.KindMySQL {
		a.tls = q.Get("tls")
	}
	return a.checkSQL()
}

func sqlDSN(kind, s string) (address, error) {
	in, err := sqlrun.ParseInfo(kind, s)
	if err != nil {
		return address{}, ErrAddress
	}
	a := address{kind: kind, sql: in}
	for _, f := range strings.Fields(s) {
		if v, ok := strings.CutPrefix(strings.ToLower(f), "sslmode="); ok {
			a.tls = v
		}
	}
	return a.checkSQL()
}

func (a address) checkSQL() (address, error) {
	if a.sql.Port == 0 {
		a.sql.Port = 5432
		if a.kind == config.KindMySQL {
			a.sql.Port = 3306
		}
	}
	if !targets.SafeHost(a.sql.Host) || a.sql.Port > 65535 || strings.Contains(a.sql.Database, "/") {
		return address{}, ErrAddress
	}
	a.host, a.port = a.sql.Host, a.sql.Port
	return a, nil
}

func sshCommand(args []string) (address, error) {
	var user, host, identity string
	port := 0
	for i := 0; i < len(args); i++ {
		a := args[i]
		switch {
		case (a == "-p" || a == "-l" || a == "-i") && i+1 < len(args):
			i++
			switch a {
			case "-p":
				n, err := strconv.Atoi(args[i])
				if err != nil {
					return address{}, ErrAddress
				}
				port = n
			case "-l":
				user = args[i]
			case "-i":
				identity = args[i]
			}
		case strings.HasPrefix(a, "-"):
			return address{}, errors.New("only -p, -l and -i are read from an ssh command; put other options in ~/.ssh/config")
		case host == "":
			host = a
		default:
			return address{}, ErrAddress
		}
	}
	if u, h, ok := strings.Cut(host, "@"); ok {
		user, host = u, h
	}
	return sshAddress(host, user, port, identity)
}

func sshAddress(host, user string, port int, identity string) (address, error) {
	if !targets.SafeHost(host) || (user != "" && !targets.SafeUser(user)) || port < 0 || port > 65535 || strings.HasPrefix(identity, "-") {
		return address{}, ErrAddress
	}
	return address{kind: config.TargetSSH, host: host, user: user, port: port, identity: identity}, nil
}

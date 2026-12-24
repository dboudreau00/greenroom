// Package desktop finds the database, container and remote tools installed
// on the machine Greenroom runs on, opens them on a dependency, and reads
// the connections people already saved in them. It never reads a stored
// password, never goes through a shell, and never puts a password in a
// command line, where other processes and endpoint logs can see it.
package desktop

import (
	"errors"
	"net/url"
	"strconv"
	"strings"

	"github.com/dboudreau00/greenroom/internal/targets"
)

// Connection kinds.
const (
	Postgres   = "postgres"
	MySQL      = "mysql"
	Docker     = "docker"
	Kubernetes = "kubernetes"
	EC2        = "ec2"
	SSH        = "ssh"
	Folder     = "folder"
	Web        = "web"
)

// Conn is what a tool needs to reach one thing.
type Conn struct {
	Kind  string
	Label string

	// postgres, mysql, ssh
	Host     string
	Port     int
	User     string
	Database string
	Password string
	SSLMode  string
	MariaDB  bool

	// ssh
	IdentityFile string

	// docker; SQL is postgres or mysql when the container is a database
	Engine    string
	Container string
	SQL       string

	// kubernetes
	Context   string
	Namespace string
	Resource  string

	// ec2
	InstanceID string
	Region     string
	Profile    string

	// folder
	Dir string

	// web
	URL string
}

func (c Conn) port(def int) string {
	if c.Port == 0 {
		return strconv.Itoa(def)
	}
	return strconv.Itoa(c.Port)
}

// check refuses values a program could read as an option or a separator.
func (c Conn) check() error {
	if c.Host != "" && !targets.SafeHost(c.Host) {
		return errors.New("the host name has characters a tool could misread")
	}
	if c.Kind == SSH && c.User != "" && !targets.SafeUser(c.User) {
		return errors.New("the user name has characters a tool could misread")
	}
	if c.Kind == Web {
		if u, err := url.Parse(c.URL); err != nil || (u.Scheme != "http" && u.Scheme != "https") {
			return errors.New("not a web address")
		}
	}
	for _, v := range []string{c.User, c.Database, c.Container, c.Resource, c.Context, c.Namespace, c.InstanceID, c.Region, c.Profile, c.IdentityFile, c.Engine} {
		if strings.HasPrefix(v, "-") || strings.ContainsAny(v, "|\"\x00\r\n") {
			return errors.New("the connection has a value a tool could misread")
		}
	}
	return nil
}

// Launch is a program to start.
type Launch struct {
	Argv []string
	// Env holds extra variables, passwords included. It is never logged.
	Env []string
	// Console opens the program in a terminal window.
	Console bool
}

// Option is one way to open a dependency.
type Option struct {
	ID    string `json:"id"`
	Tool  string `json:"tool"`
	Label string `json:"label"`
	// Note says what the tool will still ask for.
	Note string `json:"note,omitempty"`
}

// ErrNoTool is returned for a tool that is not installed or does not open
// this kind of dependency.
var ErrNoTool = errors.New("no such tool for this dependency")

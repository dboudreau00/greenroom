package engine

import (
	"context"
	"fmt"
	"net"
	"net/url"
	"strconv"
	"time"

	"github.com/dboudreau00/greenroom/internal/config"
	"github.com/dboudreau00/greenroom/internal/connect"
	"github.com/dboudreau00/greenroom/internal/desktop"
	"github.com/dboudreau00/greenroom/internal/sqlrun"
)

// Ways is how a dependency can be opened.
type Ways struct {
	// Address is the connection string without its password, to copy.
	Address string           `json:"address,omitempty"`
	Options []desktop.Option `json:"options"`
	// Local reports that tools were looked for: the caller is at this machine.
	Local bool `json:"local"`
}

// Conns describes how desktop tools reach a dependency. A database inside a
// container has two: its published port, and the container itself.
func (e *Engine) Conns(ctx context.Context, v *Env, depName string) ([]desktop.Conn, error) {
	dep, ok := v.Config.Dependency(depName)
	if !ok {
		return nil, fmt.Errorf("dependency %q not found", depName)
	}
	label := v.Config.Name + " " + dep.Name
	switch dep.Kind {
	case config.KindPostgres, config.KindMySQL:
		if dep.Via != nil {
			return e.viaConns(ctx, v, dep, label)
		}
		in, err := sqlrun.ParseInfo(dep.Kind, dep.DSN)
		if err != nil {
			return nil, err
		}
		return []desktop.Conn{{Kind: dep.Kind, Label: label, Host: in.Host, Port: in.Port, User: in.User, Password: in.Password, Database: in.Database, SSLMode: in.SSLMode}}, nil
	case config.KindDocker:
		c := desktop.Conn{Kind: desktop.Docker, Label: label, Engine: v.Config.Targets[dep.Target].Host, Container: dep.Container}
		if cli, err := v.Registry.Docker(dep.Target); err == nil {
			ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
			defer cancel()
			if ct, err := cli.Inspect(ctx, dep.Container); err == nil {
				c.SQL = connect.DatabaseKind(ct.ImageRef())
			}
		}
		return []desktop.Conn{c}, nil
	case config.KindHTTP:
		return []desktop.Conn{{Kind: desktop.Web, Label: label, URL: dep.URL}}, nil
	case config.KindKubernetes:
		return []desktop.Conn{kubeConn(v.Config.Targets[dep.Target], label, dep.Namespace, dep.Resource)}, nil
	case config.KindEC2:
		t := v.Config.Targets[dep.Target]
		return []desktop.Conn{{Kind: desktop.EC2, Label: label, InstanceID: dep.InstanceID, Region: t.Region, Profile: t.Profile}}, nil
	case config.KindCommand:
		if t := v.Config.Targets[dep.Target]; t.Kind == config.TargetSSH {
			return []desktop.Conn{sshConn(t, label)}, nil
		}
	}
	return nil, nil
}

func kubeConn(t config.Target, label, namespace, resource string) desktop.Conn {
	return desktop.Conn{Kind: desktop.Kubernetes, Label: label, Context: t.Context, Namespace: firstNonEmpty(namespace, t.Namespace), Resource: resource}
}

func sshConn(t config.Target, label string) desktop.Conn {
	return desktop.Conn{Kind: desktop.SSH, Label: label, Host: t.Host, Port: t.Port, User: t.User, IdentityFile: t.IdentityFile}
}

func (e *Engine) viaConns(ctx context.Context, v *Env, dep *config.Dependency, label string) ([]desktop.Conn, error) {
	via := dep.Via
	t := v.Config.Targets[via.Target]
	switch t.Kind {
	case config.TargetKubernetes:
		return []desktop.Conn{kubeConn(t, label, via.Namespace, via.Pod)}, nil
	case config.TargetSSH:
		return []desktop.Conn{sshConn(t, label)}, nil
	case config.TargetAWS:
		return []desktop.Conn{{Kind: desktop.EC2, Label: label, InstanceID: via.InstanceID, Region: t.Region, Profile: t.Profile}}, nil
	case config.TargetDocker:
	default:
		return nil, nil
	}
	conns := []desktop.Conn{{Kind: desktop.Docker, Label: label, Engine: t.Host, Container: via.Container, SQL: dep.Kind}}
	cli, err := v.Registry.Docker(via.Target)
	if err != nil {
		return conns, nil
	}
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	ct, err := cli.Inspect(ctx, via.Container)
	if err != nil {
		return conns, nil
	}
	c := desktop.Conn{Kind: dep.Kind, Label: label, Host: connect.EngineHost(t.Host)}
	if dep.Kind == config.KindPostgres {
		c.Port = ct.PublishedPort(5432)
		c.User = firstNonEmpty(ct.Env("POSTGRES_USER"), "postgres")
		c.Database = firstNonEmpty(ct.Env("POSTGRES_DB"), c.User)
		c.Password = ct.Env("POSTGRES_PASSWORD")
	} else {
		c.MariaDB = via.Tool == "mariadb"
		c.Port = ct.PublishedPort(3306)
		c.User = "root"
		c.Database = firstNonEmpty(ct.Env("MYSQL_DATABASE"), ct.Env("MARIADB_DATABASE"))
		c.Password = firstNonEmpty(ct.Env("MYSQL_ROOT_PASSWORD"), ct.Env("MARIADB_ROOT_PASSWORD"))
	}
	if c.Port != 0 {
		conns = append([]desktop.Conn{c}, conns...)
	}
	return conns, nil
}

// Ways lists how a dependency can be opened. Tools are only looked for when
// local is set.
func (e *Engine) Ways(ctx context.Context, v *Env, dep string, local bool) (*Ways, error) {
	conns, err := e.Conns(ctx, v, dep)
	if err != nil {
		return nil, err
	}
	w := &Ways{Options: []desktop.Option{}, Local: local}
	if len(conns) > 0 && (conns[0].Kind == desktop.Postgres || conns[0].Kind == desktop.MySQL) {
		c := conns[0]
		u := url.URL{Scheme: c.Kind, Host: net.JoinHostPort(c.Host, strconv.Itoa(c.Port)), Path: "/" + c.Database}
		if c.User != "" {
			u.User = url.User(c.User)
		}
		w.Address = u.String()
	}
	if local {
		w.Options = desktop.Options(conns)
	}
	return w, nil
}

// OpenDependency starts a desktop tool on a dependency.
func (e *Engine) OpenDependency(ctx context.Context, v *Env, dep, option, actor string) (desktop.Option, error) {
	conns, err := e.Conns(ctx, v, dep)
	if err != nil {
		return desktop.Option{}, err
	}
	return e.open(v, dep, option, actor, conns)
}

// OpenFolder starts an editor or the file manager on the environment's
// directory.
func (e *Engine) OpenFolder(v *Env, option, actor string) (desktop.Option, error) {
	return e.open(v, "", option, actor, folderConn(v))
}

func folderConn(v *Env) []desktop.Conn {
	return []desktop.Conn{{Kind: desktop.Folder, Dir: v.Config.Dir}}
}

// FolderOptions lists what can open the environment's directory.
func (e *Engine) FolderOptions(v *Env) []desktop.Option { return desktop.Options(folderConn(v)) }

func (e *Engine) open(v *Env, dep, option, actor string, conns []desktop.Conn) (desktop.Option, error) {
	launch, o, err := desktop.Plan(option, conns)
	if err != nil {
		return o, err
	}
	if err := e.startTool(launch); err != nil {
		return o, fmt.Errorf("could not start %s: %w", o.Tool, err)
	}
	e.log.Info("opened in a desktop tool", "env", v.Config.Name, "dep", dep, "tool", o.ID, "actor", actor)
	return o, nil
}

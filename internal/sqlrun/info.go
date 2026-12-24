package sqlrun

import (
	"errors"
	"net"
	"net/url"
	"strconv"
	"strings"

	"github.com/dboudreau00/greenroom/internal/config"
	"github.com/jackc/pgx/v5"
)

// Info is a DSN taken apart.
type Info struct {
	Host     string
	Port     int
	User     string
	Password string
	Database string
	SSLMode  string
}

// errDSN keeps the DSN, which may hold a password, out of the message.
var errDSN = errors.New("the connection string does not parse")

// ParseInfo reads a DSN of any form the runner accepts.
func ParseInfo(kind, dsn string) (Info, error) {
	switch kind {
	case config.KindPostgres:
		cfg, err := pgx.ParseConfig(dsn)
		if err != nil {
			return Info{}, errDSN
		}
		in := Info{Host: cfg.Host, Port: int(cfg.Port), User: cfg.User, Password: cfg.Password, Database: cfg.Database}
		if u, err := url.Parse(dsn); err == nil {
			in.SSLMode = u.Query().Get("sslmode")
		}
		return in, nil
	case config.KindMySQL:
		cfg, err := parseMySQLDSN(dsn)
		if err != nil {
			return Info{}, errDSN
		}
		in := Info{User: cfg.User, Password: cfg.Passwd, Database: cfg.DBName, Host: cfg.Addr, Port: 3306}
		if h, p, err := net.SplitHostPort(cfg.Addr); err == nil {
			in.Host = h
			in.Port, _ = strconv.Atoi(p)
		}
		return in, nil
	}
	return Info{}, errors.New("not a database: " + strings.TrimSpace(kind))
}

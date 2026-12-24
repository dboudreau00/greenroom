package connect

import (
	"strings"

	"github.com/dboudreau00/greenroom/internal/config"
)

// databaseImage tells whether an image is a database Greenroom can query
// with the client inside it, and which client that is.
func databaseImage(image string) (kind, tool string) {
	name := image[strings.LastIndexByte(image, '/')+1:]
	if i := strings.IndexAny(name, ":@"); i >= 0 {
		name = name[:i]
	}
	if strings.Contains(image, "bitnami") {
		return "", ""
	}
	switch name {
	case "postgres", "postgis", "pgvector", "timescaledb", "timescaledb-ha":
		return config.KindPostgres, "psql"
	case "mysql", "mysql-server", "percona", "percona-server":
		return config.KindMySQL, "mysql"
	case "mariadb":
		return config.KindMySQL, "mariadb"
	}
	return "", ""
}

// DatabaseKind is the SQL kind of a container image, or "".
func DatabaseKind(image string) string {
	kind, _ := databaseImage(image)
	return kind
}

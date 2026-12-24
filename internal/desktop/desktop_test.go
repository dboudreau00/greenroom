package desktop

import (
	"strings"
	"testing"
)

// launches builds every action that fits c, whether installed or not.
func launches(c Conn) map[string]Launch {
	out := map[string]Launch{}
	for _, t := range catalog() {
		for _, a := range t.actions {
			if a.fits(c) {
				out[t.option(a).ID] = a.build("/bin/"+t.id, c)
			}
		}
	}
	return out
}

func TestLaunchArguments(t *testing.T) {
	pg := Conn{Kind: Postgres, Label: "shop|db", Host: "127.0.0.1", Port: 5433, User: "app", Database: "shop", Password: "s3cret", SSLMode: "require"}
	my := Conn{Kind: MySQL, Label: "crm", Host: "h", User: "root", Database: "crm", Password: "s3cret"}
	ct := Conn{Kind: Docker, Container: "db-1", SQL: Postgres}
	wsl := Conn{Kind: Docker, Container: "db-1", Engine: "wsl://Ubuntu"}
	k8s := Conn{Kind: Kubernetes, Context: "demo", Namespace: "shop", Resource: "deployment/web"}
	ssh := Conn{Kind: SSH, Host: "bastion", Port: 2222, User: "me", IdentityFile: "/k"}
	for _, c := range []struct {
		conn     Conn
		id, want string
	}{
		{my, "mysql-workbench.open", "/bin/mysql-workbench --query root@h:3306"},
		{pg, "dbeaver.open", "/bin/dbeaver -con driver=postgres-jdbc|host=127.0.0.1|port=5433|database=shop|user=app|name=shop db|create=true|save=false|openConsole=true"},
		{pg, "heidisql.open", "/bin/heidisql --nettype=8 --host=127.0.0.1 --port=5433 --user=app --databases=shop"},
		{my, "heidisql.open", "/bin/heidisql --nettype=0 --host=h --port=3306 --user=root --databases=crm"},
		{pg, "psql.open", "/bin/psql -h 127.0.0.1 -p 5433 -U app -d shop"},
		{my, "mysql.open", "/bin/mysql --protocol=tcp -h h -P 3306 -u root -D crm"},
		{ct, "docker.shell", "/bin/docker exec -it db-1 sh"},
		{Conn{Kind: Docker, Container: "c", Engine: "ssh://me@h"}, "docker.logs", "/bin/docker -H ssh://me@h logs --tail 200 -f c"},
		{wsl, "wsl.shell", "/bin/wsl -d Ubuntu --exec docker exec -it db-1 sh"},
		{k8s, "kubectl.shell", "/bin/kubectl --context demo -n shop exec -it deployment/web -- sh"},
		{k8s, "k9s.open", "/bin/k9s --context demo --namespace shop"},
		{Conn{Kind: EC2, InstanceID: "i-1", Region: "us-east-1", Profile: "demo"}, "aws.session", "/bin/aws ssm start-session --target i-1 --region us-east-1 --profile demo"},
		{ssh, "ssh.open", "/bin/ssh -p 2222 -i /k -l me bastion"},
		{ssh, "putty.open", "/bin/putty -ssh -P 2222 -l me bastion"},
		{ssh, "winscp.open", "/bin/winscp sftp://me@bastion:2222/"},
	} {
		l, ok := launches(c.conn)[c.id]
		if !ok {
			t.Errorf("%s does not open %s", c.id, c.conn.Kind)
		} else if got := strings.Join(l.Argv, " "); got != c.want {
			t.Errorf("%s:\n got %s\nwant %s", c.id, got, c.want)
		}
	}
	if _, ok := launches(wsl)["docker.shell"]; ok {
		t.Error("the Docker CLI is offered for an engine it can not reach")
	}
}

func TestNoPasswordInArguments(t *testing.T) {
	for _, kind := range []string{Postgres, MySQL} {
		for id, l := range launches(Conn{Kind: kind, Host: "h", User: "u", Database: "d", Password: "s3cret"}) {
			if strings.Contains(strings.Join(l.Argv, " "), "s3cret") {
				t.Errorf("%s has the password in its arguments", id)
			}
		}
	}
}

func TestPlanRefusesMisleadingValues(t *testing.T) {
	for _, c := range []Conn{
		{Kind: Postgres, Host: "-oProxyCommand=x"},
		{Kind: Postgres, Host: "h", User: "a|url=jdbc:evil"},
		{Kind: Postgres, Host: "h", Database: "--command=x"},
		{Kind: Postgres, Host: "h", Database: "a\"b"},
		{Kind: SSH, Host: "h", User: "-x"},
		{Kind: Docker, Container: "--privileged"},
		{Kind: Docker, Container: "x", Engine: "wsl://Ubuntu\n"},
		{Kind: Web, URL: "file:///etc/passwd"},
		{Kind: Web, URL: "javascript:alert(1)"},
	} {
		if err := c.check(); err == nil {
			t.Errorf("%+v was accepted", c)
		}
		if got := Options([]Conn{c}); len(got) != 0 {
			t.Errorf("%+v is offered in %v", c, got)
		}
	}
	if _, _, err := Plan("calc.exe", []Conn{{Kind: Folder, Dir: "."}}); err != ErrNoTool {
		t.Errorf("unknown tool: %v", err)
	}
}

func TestOptionIDsAreUnique(t *testing.T) {
	seen := map[string]bool{}
	for _, tl := range catalog() {
		for _, a := range tl.actions {
			key := tl.id + "." + a.id + " " + a.kind
			if seen[key] {
				t.Errorf("%s twice", key)
			}
			seen[key] = true
		}
	}
}

func TestExpandPercent(t *testing.T) {
	t.Setenv("GR_A", `C:\x`)
	if got := expandPercent(`%GR_A%\y`); got != `C:\x\y` {
		t.Error(got)
	}
	if got := expandPercent(`%GR_UNSET%\y`); got != "" {
		t.Errorf("an unset variable gave %q", got)
	}
}

func TestBatchFilesAreNotStarted(t *testing.T) {
	if !isScript(`C:\bin\code.CMD`) || isScript(`C:\bin\code.exe`) {
		t.Error("batch wrappers are parsed again by cmd.exe and must be skipped")
	}
}

func TestSavedConnections(t *testing.T) {
	wb := parseWorkbench([]byte(`<?xml version="1.0"?><data grt_format="2.0"><value type="list" content-struct-name="db.mgmt.Connection">
	<value type="object" struct-name="db.mgmt.Connection" id="1"><link type="object" key="driver">com.mysql.rdbms.mysql.driver.native</link>
	<value type="dict" key="parameterValues"><value type="string" key="hostName">db</value><value type="int" key="port">3307</value><value type="string" key="userName">root</value><value type="string" key="schema">crm</value></value>
	<value type="string" key="name">CRM</value></value>
	<value type="object" struct-name="db.mgmt.Connection" id="2"><link type="object" key="driver">com.mysql.rdbms.mysql.driver.native_sshtun</link>
	<value type="dict" key="parameterValues"><value type="string" key="hostName">far</value></value><value type="string" key="name">Far</value></value></value></data>`))
	if len(wb) != 2 || wb[0] != (Saved{Tool: "MySQL Workbench", Name: "CRM", Kind: MySQL, Host: "db", Port: 3307, User: "root", Database: "crm"}) || !wb[1].Tunnel {
		t.Errorf("workbench: %+v", wb)
	}
	db := parseDBeaver([]byte(`{"connections":{"a":{"provider":"postgresql","name":"P","configuration":{"host":"h","port":"5432","database":"d","handlers":{"ssh_tunnel":{"type":"TUNNEL","enabled":true}}}},"b":{"provider":"sqlite","name":"S","configuration":{"database":"x"}}}}`))
	if len(db) != 1 || db[0].Kind != Postgres || db[0].Port != 5432 || !db[0].Tunnel {
		t.Errorf("dbeaver: %+v", db)
	}
	pp := parsePgpass([]byte("# note\nh:5432:d:app:s3cret\n*:*:*:app:s3cret\nh\\:1:*:*:app:s3\\:cret\nbroken\n"))
	if len(pp) != 2 || pp[0].Host != "h" || pp[1].Host != "h:1" || !pp[0].OwnPassword {
		t.Errorf("pgpass: %+v", pp)
	}
	reg := map[string]string{"Host": "h", "Port": "5432", "User": "u", "NetType": "8", "Databases": "a;b", "Password": "7364"}
	h, ok := heidiSession("s", func(k string) string { return reg[k] })
	if !ok || h.Kind != Postgres || h.Database != "" || h.Port != 5432 {
		t.Errorf("heidisql: %+v", h)
	}
	for _, list := range [][]Saved{parseWorkbench([]byte("<data")), parseDBeaver([]byte("{")), parsePgpass(nil)} {
		if len(list) != 0 {
			t.Errorf("broken file gave %v", list)
		}
	}
}

func TestSSHConfig(t *testing.T) {
	got := parseSSHConfig([]byte("Host a b*\n  HostName=a.example.com\n\tUser me\n  Port 2222\nHost *\n  User nobody\nMatch all\n  User x\nHost \"c\"\n"))
	if len(got) != 2 || got[0] != (SSHHost{Alias: "a", Host: "a.example.com", User: "me", Port: 2222}) || got[1] != (SSHHost{Alias: "c"}) {
		t.Errorf("%+v", got)
	}
}

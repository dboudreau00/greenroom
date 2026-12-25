package main

import (
	"bytes"
	"net"
	"strings"
	"testing"

	"github.com/dboudreau00/greenroom/internal/connect"
)

func TestParseItem(t *testing.T) {
	for in, want := range map[string]connect.Item{
		"container:db":   {Kind: connect.ItemContainer, Engine: "wsl://U", Container: "db"},
		"project:shop":   {Kind: connect.ItemProject, Engine: "wsl://U", Project: "shop"},
		"localhost:5432": {Kind: connect.ItemAddress, Address: "localhost:5432"},
		"k8s:arn:aws:eks:us-east-1:1:cluster/demo/shop/deployment/web": {Kind: connect.ItemKubernetes, Context: "arn:aws:eks:us-east-1:1:cluster/demo", Namespace: "shop", Resource: "deployment/web"},
		"ec2:demo/us-east-1/i-0123456789abcdef0":                       {Kind: connect.ItemEC2, Profile: "demo", Region: "us-east-1", InstanceID: "i-0123456789abcdef0"},
	} {
		if got, err := parseItem(in, "wsl://U"); err != nil || got != want {
			t.Errorf("%s: %+v %v", in, got, err)
		}
	}
	for _, in := range []string{"k8s:web", "ec2:i-1"} {
		if _, err := parseItem(in, ""); err == nil {
			t.Errorf("%s was accepted", in)
		}
	}
}

func TestConnectCommand(t *testing.T) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer ln.Close()
	second, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer second.Close()
	dir := t.TempDir()
	for _, c := range []struct {
		args string
		code int
		want string
	}{
		{"connect " + ln.Addr().String() + " --dry-run", 0, "nothing written"},
		{"connect " + ln.Addr().String() + " --name demo", 0, "created demo"},
		{"connect " + ln.Addr().String() + " --to demo", 3, "already connected"},
		{"connect " + second.Addr().String() + " " + ln.Addr().String() + " --to demo", 0, "added 1 dependencies to demo"},
		{"check demo", 0, "all 2 dependencies up"},
		{"connect nonsense", 3, "not recognised"},
		{"open demo nope", 3, "not found"},
	} {
		var out bytes.Buffer
		if code := run(append([]string{"-C", dir}, strings.Fields(c.args)...), &out, &out); code != c.code || !strings.Contains(out.String(), c.want) {
			t.Errorf("%s: exit %d, want %d with %q\n%s", c.args, code, c.code, c.want, out.String())
		}
	}
}

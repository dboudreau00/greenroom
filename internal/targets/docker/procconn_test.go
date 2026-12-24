package docker

import (
	"io"
	"net/url"
	"os"
	"strings"
	"testing"
	"time"
)

// TestRelayProcess is the fake "docker system dial-stdio".
func TestRelayProcess(t *testing.T) {
	switch os.Getenv("GR_RELAY") {
	case "echo":
		in, _ := io.ReadAll(os.Stdin)
		os.Stdout.WriteString("HTTP/1.1 200 OK " + string(in))
		os.Exit(0)
	case "stderr":
		os.Stderr.WriteString("permission denied\n")
		os.Exit(1)
	case "wsl":
		for _, r := range "There is no distribution\r\n" {
			os.Stdout.Write([]byte{byte(r), 0})
		}
		os.Exit(1)
	}
}

func relay(t *testing.T, mode string) (string, error) {
	t.Helper()
	t.Setenv("GR_RELAY", mode)
	conn, err := dialProc("wsl://x", []string{os.Args[0], "-test.run=TestRelayProcess"})
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	conn.Write([]byte("hello"))
	conn.(*procConn).CloseWrite()
	b, err := io.ReadAll(conn)
	return string(b), err
}

func TestProcConn(t *testing.T) {
	if got, err := relay(t, "echo"); err != nil || got != "HTTP/1.1 200 OK hello" {
		t.Errorf("echo: %q %v", got, err)
	}
	if _, err := relay(t, "stderr"); err == nil || !strings.Contains(err.Error(), "wsl://x: permission denied") {
		t.Errorf("stderr: %v", err)
	}
	if _, err := relay(t, "wsl"); err == nil || !strings.Contains(err.Error(), "There is no distribution") {
		t.Errorf("wsl: %v", err)
	}
}

func TestProcConnCloseEndsTheRelay(t *testing.T) {
	t.Setenv("GR_RELAY", "echo")
	conn, err := dialProc("x", []string{os.Args[0], "-test.run=TestRelayProcess"})
	if err != nil {
		t.Fatal(err)
	}
	conn.Close()
	for i := 0; i < 50; i++ {
		if st := conn.(*procConn).cmd.ProcessState; st != nil {
			return
		}
		time.Sleep(100 * time.Millisecond)
	}
	t.Error("the relay is still running")
}

func TestDialCommand(t *testing.T) {
	for host, want := range map[string]string{
		"ssh://me@build:2222": "ssh -o BatchMode=yes -o StrictHostKeyChecking=accept-new -o ConnectTimeout=15 -p 2222 -l me -- build docker system dial-stdio",
		"ssh://-oProxy=x":     "", "ssh://a:pw@h": "", "ssh://": "", "ssh://-x@h": "",
		"wsl://-e": "", "wsl://a%20b": "", "wsl://": "",
	} {
		u, err := url.Parse(host)
		if err != nil {
			continue
		}
		argv, err := dialCommand(u)
		if got := strings.Join(argv, " "); got != want || (err == nil) != (want != "") {
			t.Errorf("%s: %q %v", host, got, err)
		}
	}
}

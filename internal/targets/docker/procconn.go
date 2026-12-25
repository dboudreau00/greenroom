package docker

import (
	"errors"
	"fmt"
	"io"
	"net"
	"net/url"
	"os/exec"
	"regexp"
	"strings"
	"sync"
	"time"

	"github.com/dboudreau00/greenroom/internal/targets"
)

// procConn is a connection over the standard streams of a command. It
// carries engines reached with "docker system dial-stdio": ssh:// hosts and
// wsl:// distributions.
type procConn struct {
	cmd    *exec.Cmd
	in     io.WriteCloser
	out    io.ReadCloser
	stderr *tail
	name   string

	readMu sync.Mutex
	opened bool
	head   []byte
	once   sync.Once
	done   chan struct{}
}

var distroRe = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._-]*$`)

// dialCommand returns the command that relays to the engine behind an
// ssh:// or wsl:// host.
func dialCommand(u *url.URL) ([]string, error) {
	switch u.Scheme {
	case "wsl":
		if !isWindows() {
			return nil, errors.New("wsl docker hosts are only available on Windows")
		}
		if !distroRe.MatchString(u.Host) {
			return nil, errors.New("wsl docker host needs a distribution, like wsl://Ubuntu")
		}
		return []string{"wsl.exe", "-d", u.Host, "--exec", "docker", "system", "dial-stdio"}, nil
	case "ssh":
		host, user, port := u.Hostname(), u.User.Username(), u.Port()
		if !targets.SafeHost(host) || (user != "" && !targets.SafeUser(user)) {
			return nil, errors.New("ssh docker host must look like ssh://user@host")
		}
		if _, has := u.User.Password(); has {
			return nil, errors.New("ssh docker host takes no password; use a key or an agent")
		}
		args := []string{"ssh", "-o", "BatchMode=yes", "-o", "StrictHostKeyChecking=accept-new", "-o", "ConnectTimeout=15"}
		if port != "" {
			args = append(args, "-p", port)
		}
		if user != "" {
			args = append(args, "-l", user)
		}
		return append(args, "--", host, "docker", "system", "dial-stdio"), nil
	}
	return nil, fmt.Errorf("unsupported scheme %q", u.Scheme)
}

func dialProc(name string, argv []string) (net.Conn, error) {
	cmd := exec.Command(argv[0], argv[1:]...)
	targets.HideConsole(cmd)
	in, err := cmd.StdinPipe()
	if err != nil {
		return nil, err
	}
	out, err := cmd.StdoutPipe()
	if err != nil {
		return nil, err
	}
	c := &procConn{cmd: cmd, in: in, out: out, stderr: &tail{}, name: name, done: make(chan struct{})}
	cmd.Stderr = c.stderr
	if err := cmd.Start(); err != nil {
		return nil, err
	}
	return c, nil
}

func (c *procConn) Read(b []byte) (int, error) {
	c.readMu.Lock()
	defer c.readMu.Unlock()
	if !c.opened {
		if err := c.checkAnswer(); err != nil {
			return 0, err
		}
		c.opened = true
	}
	if len(c.head) > 0 {
		n := copy(b, c.head)
		c.head = c.head[n:]
		return n, nil
	}
	return c.out.Read(b)
}

// checkAnswer reads the start of the first response. Anything but HTTP is
// the relay itself reporting a failure: wsl.exe does so on stdout, ssh and
// docker on stderr.
func (c *procConn) checkAnswer() error {
	const proto = "HTTP/"
	head := make([]byte, len(proto))
	n, err := io.ReadFull(c.out, head)
	if err == nil && string(head) == proto {
		c.head = head
		return nil
	}
	rest, _ := io.ReadAll(io.LimitReader(c.out, 2048))
	msg := plainText(append(head[:n], rest...))
	if msg == "" {
		c.stderr.settle()
		msg = c.stderr.String()
	}
	if msg == "" {
		msg = "the docker relay ended without an answer"
	}
	return fmt.Errorf("%s: %s", c.name, msg)
}

func (c *procConn) Write(b []byte) (int, error) { return c.in.Write(b) }

func (c *procConn) CloseWrite() error { return c.in.Close() }

// Close ends the relay. Closing its input makes it exit by itself, which
// also ends the process on the far side; the kill is for one that does not.
func (c *procConn) Close() error {
	c.once.Do(func() {
		c.in.Close()
		c.out.Close()
		go func() {
			t := time.AfterFunc(2*time.Second, func() { c.cmd.Process.Kill() })
			c.cmd.Wait()
			t.Stop()
			close(c.done)
		}()
	})
	return nil
}

func (c *procConn) LocalAddr() net.Addr              { return procAddr(c.name) }
func (c *procConn) RemoteAddr() net.Addr             { return procAddr(c.name) }
func (c *procConn) SetDeadline(time.Time) error      { return nil }
func (c *procConn) SetReadDeadline(time.Time) error  { return nil }
func (c *procConn) SetWriteDeadline(time.Time) error { return nil }

type procAddr string

func (a procAddr) Network() string { return "exec" }
func (a procAddr) String() string  { return string(a) }

// tail keeps the first part of a command's stderr.
type tail struct {
	mu sync.Mutex
	b  []byte
}

func (t *tail) Write(p []byte) (int, error) {
	t.mu.Lock()
	defer t.mu.Unlock()
	if room := 2048 - len(t.b); room > 0 {
		t.b = append(t.b, p[:min(room, len(p))]...)
	}
	return len(p), nil
}

// settle waits briefly for stderr, which is copied on its own goroutine.
func (t *tail) settle() {
	for i := 0; i < 20 && t.String() == ""; i++ {
		time.Sleep(10 * time.Millisecond)
	}
}

func (t *tail) String() string {
	t.mu.Lock()
	defer t.mu.Unlock()
	return plainText(t.b)
}

// plainText reads a program's message; wsl.exe writes UTF-16.
func plainText(b []byte) string {
	return strings.Join(strings.Fields(strings.ReplaceAll(string(b), "\x00", "")), " ")
}

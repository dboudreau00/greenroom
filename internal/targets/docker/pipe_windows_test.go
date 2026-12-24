//go:build windows

package docker

import (
	"bufio"
	"context"
	"fmt"
	"io"
	"net/http"
	"strings"
	"syscall"
	"testing"
	"time"
	"unsafe"

	"github.com/dboudreau00/greenroom/internal/targets"
)

var (
	kernel32         = syscall.NewLazyDLL("kernel32.dll")
	createNamedPipe  = kernel32.NewProc("CreateNamedPipeW")
	connectNamedPipe = kernel32.NewProc("ConnectNamedPipe")
)

// pipeServer reads and writes one connection of a message-mode pipe, the
// mode the engine uses. A zero-byte message reads as end of input.
type pipeServer struct{ h syscall.Handle }

func (p pipeServer) Read(b []byte) (int, error) {
	var n uint32
	if err := syscall.ReadFile(p.h, b, &n, nil); err != nil && err != syscall.Errno(234) {
		return 0, err
	}
	if n == 0 {
		return 0, io.EOF
	}
	return int(n), nil
}

func (p pipeServer) Write(b []byte) (int, error) {
	var n uint32
	err := syscall.WriteFile(p.h, b, &n, nil)
	return int(n), err
}

// serveEngine answers ping, exec create, exec start (echoing stdin back
// after end of input) and exec inspect.
func serveEngine(t *testing.T, name string) {
	t.Helper()
	path, _ := syscall.UTF16PtrFromString(name)
	open := func() (syscall.Handle, bool) {
		h, _, _ := createNamedPipe.Call(uintptr(unsafe.Pointer(path)), 0x3, 0x4, 255, 65536, 65536, 0, 0)
		return syscall.Handle(h), syscall.Handle(h) != syscall.InvalidHandle
	}
	next, ok := open()
	if !ok {
		t.Fatal("could not create the pipe")
	}
	handle := func(h syscall.Handle) {
		defer syscall.CloseHandle(h)
		conn := pipeServer{h}
		br := bufio.NewReader(conn)
		for {
			req, err := http.ReadRequest(br)
			if err != nil {
				return
			}
			io.Copy(io.Discard, req.Body)
			body := `{"Id":"e1","Version":"99","ExitCode":0,"Running":false}`
			if strings.HasSuffix(req.URL.Path, "/start") {
				io.WriteString(conn, "HTTP/1.1 101 UPGRADED\r\nContent-Type: application/vnd.docker.raw-stream\r\nConnection: Upgrade\r\nUpgrade: tcp\r\n\r\n")
				in, _ := io.ReadAll(br)
				conn.Write(append([]byte{1, 0, 0, 0, 0, 0, 0, byte(len(in))}, in...))
				return
			}
			fmt.Fprintf(conn, "HTTP/1.1 200 OK\r\nApi-Version: 1.44\r\nContent-Type: application/json\r\nContent-Length: %d\r\n\r\n%s", len(body), body)
		}
	}
	go func() {
		for {
			h := next
			connectNamedPipe.Call(uintptr(h), 0)
			if next, ok = open(); !ok {
				return
			}
			go handle(h)
		}
	}()
}

func TestNamedPipe(t *testing.T) {
	name := fmt.Sprintf(`\\.\pipe\greenroom_test_%d`, time.Now().UnixNano())
	serveEngine(t, name)
	c, err := New(Options{Host: "npipe://" + strings.ReplaceAll(name, `\`, "/")})
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if v, err := c.Ping(ctx); err != nil || !strings.Contains(v, "99") {
		t.Fatalf("ping: %q %v", v, err)
	}
	res, err := c.Run(ctx, targets.RunSpec{Container: "x", Argv: []string{"cat"}, Stdin: strings.NewReader("seed")}, nil)
	if err != nil || res.Stdout != "seed" {
		t.Fatalf("exec with stdin: %q %v", res.Stdout, err)
	}
}

func TestMissingPipeFailsAtOnce(t *testing.T) {
	start := time.Now()
	_, err := dialPipe(context.Background(), `\\.\pipe\greenroom_no_such_pipe`)
	if err == nil || !strings.Contains(err.Error(), "Docker Desktop") || time.Since(start) > time.Second {
		t.Errorf("%v after %s", err, time.Since(start))
	}
}

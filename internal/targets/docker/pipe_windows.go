//go:build windows

package docker

import (
	"context"
	"errors"
	"net"
	"os"
	"syscall"
	"time"
)

const errPipeBusy = syscall.Errno(231)

func isWindows() bool { return true }

// pipeConn adapts a named pipe to net.Conn. The handle is opened for
// overlapped I/O: on a synchronous handle a pending read blocks every write,
// and an HTTP connection always has a read pending.
type pipeConn struct {
	*os.File
}

func dialPipe(ctx context.Context, p string) (net.Conn, error) {
	for {
		f, err := os.OpenFile(p, os.O_RDWR|syscall.FILE_FLAG_OVERLAPPED, 0)
		if err == nil {
			return &pipeConn{f}, nil
		}
		if errors.Is(err, os.ErrNotExist) {
			return nil, errors.New("no Docker engine is listening on " + p + " (is Docker Desktop running? For Docker inside WSL set DOCKER_HOST to wsl://DISTRIBUTION)")
		}
		if !errors.Is(err, errPipeBusy) {
			return nil, err
		}
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-time.After(50 * time.Millisecond):
		}
	}
}

// CloseWrite ends the input stream. The engine's pipe is in message mode and
// reads a zero-byte message as end of input.
func (c *pipeConn) CloseWrite() error {
	_, err := c.File.Write(nil)
	return err
}

func (c *pipeConn) LocalAddr() net.Addr  { return pipeAddr(c.Name()) }
func (c *pipeConn) RemoteAddr() net.Addr { return pipeAddr(c.Name()) }

type pipeAddr string

func (a pipeAddr) Network() string { return "npipe" }
func (a pipeAddr) String() string  { return string(a) }

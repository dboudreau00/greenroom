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
// and an HTTP connection always has a read pending. Reads and writes go
// through two handles of the same pipe, since one os.File keeps a single
// position for both.
type pipeConn struct {
	r, w *os.File
}

func dialPipe(ctx context.Context, p string) (net.Conn, error) {
	for {
		f, err := os.OpenFile(p, os.O_RDWR|syscall.FILE_FLAG_OVERLAPPED, 0)
		if err == nil {
			return newPipeConn(f)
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

func newPipeConn(f *os.File) (net.Conn, error) {
	self, err := syscall.GetCurrentProcess()
	if err != nil {
		f.Close()
		return nil, err
	}
	var dup syscall.Handle
	if err := syscall.DuplicateHandle(self, syscall.Handle(f.Fd()), self, &dup, 0, false, syscall.DUPLICATE_SAME_ACCESS); err != nil {
		f.Close()
		return nil, err
	}
	return &pipeConn{r: f, w: os.NewFile(uintptr(dup), f.Name())}, nil
}

func (c *pipeConn) Read(b []byte) (int, error)  { return c.r.Read(b) }
func (c *pipeConn) Write(b []byte) (int, error) { return c.w.Write(b) }

// CloseWrite ends the input stream. The engine's pipe is in message mode and
// reads a zero-byte message as end of input.
func (c *pipeConn) CloseWrite() error {
	_, err := c.w.Write(nil)
	return err
}

func (c *pipeConn) Close() error {
	err := c.w.Close()
	if rerr := c.r.Close(); err == nil {
		err = rerr
	}
	return err
}

func (c *pipeConn) LocalAddr() net.Addr  { return pipeAddr(c.r.Name()) }
func (c *pipeConn) RemoteAddr() net.Addr { return pipeAddr(c.r.Name()) }

func (c *pipeConn) SetDeadline(t time.Time) error {
	c.w.SetWriteDeadline(t)
	return c.r.SetReadDeadline(t)
}
func (c *pipeConn) SetReadDeadline(t time.Time) error  { return c.r.SetReadDeadline(t) }
func (c *pipeConn) SetWriteDeadline(t time.Time) error { return c.w.SetWriteDeadline(t) }

type pipeAddr string

func (a pipeAddr) Network() string { return "npipe" }
func (a pipeAddr) String() string  { return string(a) }

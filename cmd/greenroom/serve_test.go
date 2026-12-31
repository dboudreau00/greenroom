package main

import (
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestRunningPortal(t *testing.T) {
	answer := `{"ok":true,"version":"v1","environments":0}`
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { io.WriteString(w, answer) }))
	defer srv.Close()
	_, port, _ := net.SplitHostPort(srv.Listener.Addr().String())
	if got := runningPortal("127.0.0.1:" + port); got != "http://localhost:"+port+"/" {
		t.Errorf("a running portal was not found: %q", got)
	}
	// Something else on the port is not Greenroom.
	answer = `<html>hello</html>`
	if got := runningPortal("127.0.0.1:" + port); got != "" {
		t.Errorf("another program was taken for Greenroom: %q", got)
	}
	srv.Close()
	if got := runningPortal("127.0.0.1:" + port); got != "" {
		t.Errorf("a closed port: %q", got)
	}
	if got := runningPortal("nonsense"); got != "" {
		t.Errorf("a bad address: %q", got)
	}
}

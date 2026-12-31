package server

import (
	"strings"
	"testing"

	"github.com/dboudreau00/greenroom/internal/desktop"
)

func TestToolsOnlyAtThisMachine(t *testing.T) {
	if !desktop.Available() {
		t.Setenv("DISPLAY", ":0")
	}
	anywhere, eng := newTestServer(t, "")
	local := loopbackServer(t, eng, "")
	open := "/api/v1/environments/demo/dependencies/api/open"
	if code, body := call(t, "POST", local.URL+open, `{"tool":"no-such-tool"}`); code != 404 {
		t.Errorf("local: %d %s", code, body)
	}
	for name, h := range map[string][]string{"X-Forwarded-For": {"X-Forwarded-For", "10.0.0.1"}, "Forwarded": {"Forwarded", "for=10.0.0.1"}, "Via": {"Via", "1.1 p"}, "X-Real-IP": {"X-Real-IP", "10.0.0.1"}} {
		if code, _ := call(t, "POST", local.URL+open, `{"tool":"browser"}`, h...); code != 403 {
			t.Errorf("%s: %d", name, code)
		}
		if code, body := call(t, "GET", local.URL+"/api/v1/tools", "", h...); code != 200 || !strings.Contains(body, `"local": false`) || strings.Contains(body, `"path"`) {
			t.Errorf("%s: tools %d %s", name, code, body)
		}
		if code, body := call(t, "GET", local.URL+open, "", h...); code != 200 || !strings.Contains(body, `"local": false`) || !strings.Contains(body, `"options": []`) {
			t.Errorf("%s: ways %d %s", name, code, body)
		}
	}
	if code, body := call(t, "GET", local.URL+open, ""); code != 200 || !strings.Contains(body, `"local": true`) {
		t.Errorf("local ways: %d %s", code, body)
	}
	if code, _ := call(t, "POST", anywhere.URL+open, `{"tool":"browser"}`); code != 403 {
		t.Errorf("a portal that listens beyond loopback: %d", code)
	}
	off := false
	eng.Workspace().DesktopTools = &off
	if code, _ := call(t, "POST", local.URL+open, `{"tool":"browser"}`); code != 403 {
		t.Errorf("desktopTools false: %d", code)
	}
}

func TestConnectAPI(t *testing.T) {
	srv, _ := newTestServer(t, "secret")
	for _, r := range []string{"GET /connect/sources", "GET /connect/kubernetes", "GET /connect/ec2", "POST /connect/test", "POST /connect", "GET /tools", "GET /environments/demo/open", "POST /environments/demo/open", "GET /environments/demo/dependencies/api/open", "POST /environments/demo/dependencies/api/open"} {
		method, path, _ := strings.Cut(r, " ")
		if code, _ := call(t, method, srv.URL+"/api/v1"+path, "{}"); code != 401 {
			t.Errorf("%s without a token: %d", r, code)
		}
	}
	auth := []string{"Authorization", "Bearer secret"}
	addr := strings.TrimPrefix(srv.URL, "http://")
	body := `{"name":"mine","items":[{"address":"` + addr + `"}]}`
	if code, b := call(t, "POST", srv.URL+"/api/v1/connect/test", body, auth...); code != 200 || !strings.Contains(b, `"ok": true`) {
		t.Errorf("test: %d %s", code, b)
	}
	for want, body := range map[int]string{201: body, 404: `{"env":"nope","items":[{"address":"h:1"}]}`, 400: `{"items":[]}`} {
		if code, b := call(t, "POST", srv.URL+"/api/v1/connect", body, auth...); code != want {
			t.Errorf("%s: %d, want %d: %s", body, code, want, b)
		}
	}
	if code, _ := call(t, "POST", srv.URL+"/api/v1/connect", body, auth...); code != 409 {
		t.Errorf("same name again: %d", code)
	}
}

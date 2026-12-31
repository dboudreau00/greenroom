package server

import (
	"os"
	"strings"
	"testing"
)

func TestSetupAPI(t *testing.T) {
	t.Setenv("DOCKER_HOST", "")
	os.Unsetenv("DOCKER_HOST")
	srv, _ := newTestServer(t, "secret")
	for _, r := range []string{"GET /setup", "POST /setup", "POST /example"} {
		method, path, _ := strings.Cut(r, " ")
		if code, _ := call(t, method, srv.URL+"/api/v1"+path, "{}"); code != 401 {
			t.Errorf("%s without a token: %d", r, code)
		}
	}
	auth := []string{"Authorization", "Bearer secret"}
	code, body := call(t, "GET", srv.URL+"/api/v1/setup", "", auth...)
	if code != 200 || !strings.Contains(body, `"engines"`) || !strings.Contains(body, `"environments": 1`) {
		t.Fatalf("setup: %d %s", code, body)
	}
	for body, want := range map[string]int{`{"dockerHost":"tcp://203.0.113.9:2375"}`: 400, `{"dockerHost":"ssh://-oProxyCommand=x"}`: 400, `not json`: 400, `{"dockerHost":""}`: 200} {
		if code, b := call(t, "POST", srv.URL+"/api/v1/setup", body, auth...); code != want {
			t.Errorf("%s: %d, want %d: %s", body, code, want, b)
		}
	}
	// A token portal is not "at this machine", so the containers are not
	// started for the caller, who gets the command instead.
	code, body = call(t, "POST", srv.URL+"/api/v1/example", `{"start":true}`, auth...)
	if code != 201 || !strings.Contains(body, `"started": false`) || !strings.Contains(body, "compose") {
		t.Errorf("example: %d %s", code, body)
	}
	if code, _ := call(t, "POST", srv.URL+"/api/v1/example", "", auth...); code != 409 {
		t.Errorf("example twice: %d", code)
	}
}

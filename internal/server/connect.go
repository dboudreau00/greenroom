package server

import (
	"encoding/json"
	"errors"
	"net"
	"net/http"

	"github.com/dboudreau00/greenroom/internal/connect"
	"github.com/dboudreau00/greenroom/internal/desktop"
	"github.com/dboudreau00/greenroom/internal/engine"
)

func (s *Server) connectRoutes() {
	m := s.mux
	m.HandleFunc("GET /api/v1/connect/sources", s.auth(s.connectSources))
	m.HandleFunc("GET /api/v1/connect/kubernetes", s.auth(s.connectKubernetes))
	m.HandleFunc("GET /api/v1/connect/ec2", s.auth(s.connectEC2))
	m.HandleFunc("POST /api/v1/connect/test", s.auth(s.connectTest))
	m.HandleFunc("POST /api/v1/connect", s.auth(s.connectCreate))
	m.HandleFunc("GET /api/v1/tools", s.auth(s.tools))
	m.HandleFunc("GET /api/v1/environments/{env}/open", s.auth(s.folderWays))
	m.HandleFunc("POST /api/v1/environments/{env}/open", s.auth(s.openFolder))
	m.HandleFunc("GET /api/v1/environments/{env}/dependencies/{dep}/open", s.auth(s.ways))
	m.HandleFunc("POST /api/v1/environments/{env}/dependencies/{dep}/open", s.auth(s.openDependency))
}

// isLocal reports whether the request comes from a person at the machine
// the portal runs on. Listing saved connections and starting programs are
// limited to that; anything unclear, such as a proxy in between, is a no.
func (s *Server) isLocal(r *http.Request) bool {
	if !s.opt.Loopback || !desktop.Available() {
		return false
	}
	if on := s.eng.Workspace().DesktopTools; on != nil && !*on {
		return false
	}
	for _, h := range []string{"Forwarded", "X-Forwarded-For", "X-Forwarded-Host", "X-Forwarded-Proto", "X-Real-Ip", "Via"} {
		if r.Header.Get(h) != "" {
			return false
		}
	}
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return false
	}
	ip := net.ParseIP(host)
	return ip != nil && ip.IsLoopback() && isLoopback(r.Host)
}

const notLocal = "only available in a browser on the machine Greenroom runs on"

func (s *Server) connectSources(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, connect.Discover(r.Context(), s.isLocal(r)))
}

func (s *Server) connectKubernetes(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	c, err := connect.BrowseKubernetes(r.Context(), q.Get("context"), q.Get("namespace"))
	if err != nil {
		jsonError(w, http.StatusBadGateway, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, c)
}

func (s *Server) connectEC2(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	list, err := connect.BrowseEC2(r.Context(), q.Get("profile"), q.Get("region"))
	if err != nil {
		jsonError(w, http.StatusBadGateway, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, list)
}

func (s *Server) connectBody(w http.ResponseWriter, r *http.Request) (engine.ConnectRequest, bool) {
	var req engine.ConnectRequest
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 64*1024)).Decode(&req); err != nil {
		jsonError(w, http.StatusBadRequest, "bad json: "+err.Error())
		return req, false
	}
	if req.Env != "" {
		if _, err := s.eng.Env(req.Env); err != nil {
			jsonError(w, http.StatusNotFound, err.Error())
			return req, false
		}
	}
	req.Local, req.Actor = s.isLocal(r), actorOf(r)
	return req, true
}

func (s *Server) connectTest(w http.ResponseWriter, r *http.Request) {
	req, ok := s.connectBody(w, r)
	if !ok {
		return
	}
	res, err := s.eng.TestConnect(r.Context(), req)
	if err != nil {
		jsonError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (s *Server) connectCreate(w http.ResponseWriter, r *http.Request) {
	req, ok := s.connectBody(w, r)
	if !ok {
		return
	}
	res, err := s.eng.Connect(r.Context(), req)
	if err != nil {
		status := http.StatusBadRequest
		if errors.Is(err, engine.ErrExists) {
			status = http.StatusConflict
		}
		jsonError(w, status, err.Error())
		return
	}
	writeJSON(w, http.StatusCreated, res)
}

func (s *Server) tools(w http.ResponseWriter, r *http.Request) {
	out := map[string]any{"local": false, "tools": []desktop.Tool{}, "missing": []string{}}
	if s.isLocal(r) {
		out["local"] = true
		out["tools"], out["missing"] = desktop.Tools()
	}
	writeJSON(w, http.StatusOK, out)
}

func (s *Server) ways(w http.ResponseWriter, r *http.Request) {
	v, err := s.eng.Env(r.PathValue("env"))
	if err != nil {
		jsonError(w, http.StatusNotFound, err.Error())
		return
	}
	if _, ok := v.Config.Dependency(r.PathValue("dep")); !ok {
		jsonError(w, http.StatusNotFound, "dependency not found")
		return
	}
	res, err := s.eng.Ways(r.Context(), v, r.PathValue("dep"), s.isLocal(r))
	if err != nil {
		jsonError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (s *Server) folderWays(w http.ResponseWriter, r *http.Request) {
	v, err := s.eng.Env(r.PathValue("env"))
	if err != nil {
		jsonError(w, http.StatusNotFound, err.Error())
		return
	}
	res := engine.Ways{Options: []desktop.Option{}, Local: s.isLocal(r)}
	if res.Local {
		res.Options = s.eng.FolderOptions(v)
	}
	writeJSON(w, http.StatusOK, res)
}

// openRequest checks the caller and reads which tool to start. The client
// only ever names an option; the program and its arguments come from the
// catalog and the environment file.
func (s *Server) openRequest(w http.ResponseWriter, r *http.Request) (*engine.Env, string, bool) {
	if !s.isLocal(r) {
		jsonError(w, http.StatusForbidden, notLocal)
		return nil, "", false
	}
	v, err := s.eng.Env(r.PathValue("env"))
	if err != nil {
		jsonError(w, http.StatusNotFound, err.Error())
		return nil, "", false
	}
	var body struct {
		Tool string `json:"tool"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4*1024)).Decode(&body); err != nil {
		jsonError(w, http.StatusBadRequest, "bad json: "+err.Error())
		return nil, "", false
	}
	return v, body.Tool, true
}

func (s *Server) opened(w http.ResponseWriter, o desktop.Option, err error) {
	if err != nil {
		status := http.StatusBadRequest
		if errors.Is(err, desktop.ErrNoTool) {
			status = http.StatusNotFound
		}
		jsonError(w, status, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, o)
}

func (s *Server) openDependency(w http.ResponseWriter, r *http.Request) {
	v, tool, ok := s.openRequest(w, r)
	if !ok {
		return
	}
	if _, ok := v.Config.Dependency(r.PathValue("dep")); !ok {
		jsonError(w, http.StatusNotFound, "dependency not found")
		return
	}
	o, err := s.eng.OpenDependency(r.Context(), v, r.PathValue("dep"), tool, actorOf(r))
	s.opened(w, o, err)
}

func (s *Server) openFolder(w http.ResponseWriter, r *http.Request) {
	v, tool, ok := s.openRequest(w, r)
	if !ok {
		return
	}
	o, err := s.eng.OpenFolder(v, tool, actorOf(r))
	s.opened(w, o, err)
}

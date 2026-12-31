package server

import (
	"encoding/json"
	"errors"
	"net/http"

	"github.com/dboudreau00/greenroom/internal/engine"
)

func (s *Server) setupRoutes() {
	m := s.mux
	m.HandleFunc("GET /api/v1/setup", s.auth(s.setup))
	m.HandleFunc("POST /api/v1/setup", s.auth(s.setupSave))
	m.HandleFunc("POST /api/v1/example", s.auth(s.exampleInstall))
}

func (s *Server) setup(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, s.eng.Setup(r.Context()))
}

func (s *Server) setupSave(w http.ResponseWriter, r *http.Request) {
	var body struct {
		DockerHost string `json:"dockerHost"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4*1024)).Decode(&body); err != nil {
		jsonError(w, http.StatusBadRequest, "bad json: "+err.Error())
		return
	}
	if err := s.eng.SetDockerHost(r.Context(), body.DockerHost, actorOf(r)); err != nil {
		status := http.StatusBadRequest
		if errors.Is(err, engine.ErrFixed) {
			status = http.StatusConflict
		}
		jsonError(w, status, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, s.eng.Setup(r.Context()))
}

// exampleInstall adds the bundled example. Its containers are only started
// for a person at the machine Greenroom runs on; anyone else gets the
// command to run.
func (s *Server) exampleInstall(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Start bool `json:"start"`
	}
	if r.Body != nil && r.ContentLength != 0 {
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4*1024)).Decode(&body); err != nil {
			jsonError(w, http.StatusBadRequest, "bad json: "+err.Error())
			return
		}
	}
	res, err := s.eng.InstallExample(r.Context(), body.Start && s.isLocal(r), actorOf(r))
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

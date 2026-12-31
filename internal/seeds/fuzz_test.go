package seeds

import (
	"encoding/json"
	"testing"

	"github.com/dboudreau00/greenroom/internal/config"
)

// FuzzJSONEdits checks the textual edits on files people write by hand: no
// panic on any input, and a file that was valid stays valid and gains
// exactly what was asked for.
func FuzzJSONEdits(f *testing.F) {
	for _, s := range []string{`{}`, `{"dependencies":[]}`, "{\n  // c\n  \"dependencies\": [\n    {\"name\":\"a\"} // x\n  ],\n  \"targets\": {}\n}", `{"dependencies":[1,2],"targets":{"a":{}},"pin":{"persona":"p"}}`,
		"{\r\n\t\"dependencies\": [ /* in */ ]\r\n}", `{"dependencies":{}}`, `[`, `{"a":"\"]}"}`, `{"dependencies":[[],[{}]]}`} {
		f.Add(s)
	}
	f.Fuzz(func(t *testing.T, text string) {
		in := []byte(text)
		var before map[string]json.RawMessage
		valid := json.Unmarshal(config.StripComments(in), &before) == nil
		out, err := AppendTopLevel(in, "dependencies", map[string]any{"name": "new"})
		if err == nil {
			out, err = SetIn(out, "targets", "added", map[string]any{"kind": "local"})
		}
		if err == nil {
			out, err = SetPinText(out, "baseline", 1)
		}
		if err == nil {
			out, err = SetTopLevel(out, "dockerHost", "wsl://x")
		}
		if err != nil {
			return
		}
		var after struct {
			Dependencies []json.RawMessage          `json:"dependencies"`
			Targets      map[string]json.RawMessage `json:"targets"`
			Pin          config.Pin                 `json:"pin"`
			DockerHost   string                     `json:"dockerHost"`
		}
		if err := json.Unmarshal(config.StripComments(out), &after); err != nil {
			if valid {
				t.Fatalf("a valid file became invalid: %v\n%s", err, out)
			}
			return
		}
		if !valid {
			return
		}
		// Read the way the loader reads it, keys without regard to case.
		var was struct {
			Dependencies []json.RawMessage `json:"dependencies"`
		}
		json.Unmarshal(config.StripComments(in), &was)
		if len(after.Dependencies) != len(was.Dependencies)+1 || after.Targets["added"] == nil || after.Pin.Persona != "baseline" || after.Pin.Version != 1 || after.DockerHost != "wsl://x" {
			t.Fatalf("the edit did not take:\n%s", out)
		}
	})
}

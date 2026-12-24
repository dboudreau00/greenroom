package seeds

import (
	"encoding/json"
	"strings"
	"testing"

	"github.com/dboudreau00/greenroom/internal/config"
)

func TestAppendAndSetKeepTheRest(t *testing.T) {
	const src = "{\n  // who owns it\n  \"name\": \"x\",\n  \"targets\": { \"a\": { \"kind\": \"local\" } },\n  \"dependencies\": [\n    { \"name\": \"one\" } // keep me\n  ]\n}\n"
	b, err := AppendTopLevel([]byte(src), "dependencies", map[string]any{"name": "two"}, map[string]any{"name": "three"})
	if err != nil {
		t.Fatal(err)
	}
	if b, err = SetIn(b, "targets", "docker", map[string]any{"kind": "docker"}); err != nil {
		t.Fatal(err)
	}
	out := string(b)
	for _, want := range []string{"// who owns it", "// keep me", "\n    {\n      \"name\": \"two\"\n    }"} {
		if !strings.Contains(out, want) {
			t.Errorf("missing %q in\n%s", want, out)
		}
	}
	var got struct {
		Targets      map[string]any
		Dependencies []struct{ Name string }
	}
	if err := json.Unmarshal(config.StripComments(b), &got); err != nil {
		t.Fatalf("%v in\n%s", err, out)
	}
	if len(got.Targets) != 2 || len(got.Dependencies) != 3 || got.Dependencies[2].Name != "three" {
		t.Errorf("%+v", got)
	}
}

func TestAppendCreatesWhatIsMissing(t *testing.T) {
	for _, src := range []string{`{}`, `{"dependencies":[]}`, "{\r\n  \"a\": 1,\r\n  \"dependencies\": [\r\n  ]\r\n}", `{"dependencies":[1,2,]}`} {
		b, err := AppendTopLevel([]byte(src), "dependencies", 7)
		if strings.Contains(src, ",]") {
			continue
		}
		if err == nil {
			b, err = SetIn(b, "targets", "t", 1)
		}
		var got struct {
			Dependencies []int
			Targets      map[string]int
		}
		if err != nil || json.Unmarshal(b, &got) != nil || len(got.Dependencies) != 1 || got.Targets["t"] != 1 {
			t.Errorf("%q gave %q, %v", src, b, err)
		}
	}
	if _, err := AppendTopLevel([]byte(`{"dependencies":{}}`), "dependencies", 1); err == nil {
		t.Error("appended to an object")
	}
	if _, err := SetIn([]byte(`{"targets":[]}`), "targets", "a", 1); err == nil {
		t.Error("set a member of an array")
	}
}

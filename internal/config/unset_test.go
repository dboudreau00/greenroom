package config

import "testing"

func TestUnsetPlaceholdersAreNamed(t *testing.T) {
	t.Setenv("GR_SET", "h")
	text := `{"name":"x","env":{"A":"1"},"dependencies":[
		{"name":"db","kind":"postgres","dsn":"postgres://u:${GR_MISSING}@${GR_SET}/${A}?x=${GR_DEFAULTED:-1}&y=$${GR_ESCAPED}&z=${S}"},
		{"name":"t","kind":"tcp","address":"${GR_MISSING}:1"}]}`
	env, err := ParseEnvironment(t.TempDir(), []byte(text), map[string]string{"S": "1"})
	if err != nil {
		t.Fatal(err)
	}
	if len(env.Unset) != 1 || env.Unset[0] != "GR_MISSING" {
		t.Errorf("unset: %v", env.Unset)
	}
}

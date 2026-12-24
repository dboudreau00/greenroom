package aws

import (
	"os"
	"path/filepath"
	"sort"
	"strings"
)

// ProfileInfo is one profile of the shared AWS files.
type ProfileInfo struct {
	Name   string `json:"name"`
	Region string `json:"region,omitempty"`
}

// Profiles lists the profile names of the shared config and credentials
// files. Keys are not returned.
func Profiles() []ProfileInfo {
	home, _ := os.UserHomeDir()
	file := func(env, name string) string {
		if p := os.Getenv(env); p != "" {
			return p
		}
		return filepath.Join(home, ".aws", name)
	}
	regions := map[string]string{}
	for sec, vals := range readINI(file("AWS_CONFIG_FILE", "config")) {
		name, isProfile := strings.CutPrefix(sec, "profile ")
		if isProfile || sec == "default" {
			regions[strings.TrimSpace(name)] = vals["region"]
		}
	}
	for name := range readINI(file("AWS_SHARED_CREDENTIALS_FILE", "credentials")) {
		if _, ok := regions[name]; !ok {
			regions[name] = ""
		}
	}
	out := []ProfileInfo{}
	for name, region := range regions {
		out = append(out, ProfileInfo{Name: name, Region: region})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Name < out[j].Name })
	return out
}

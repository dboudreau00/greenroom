package config

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
)

var secretNameRe = regexp.MustCompile(`^[A-Za-z_][A-Za-z0-9_]*$`)

// ReadSecrets reads NAME=value lines from dir/secrets.env. A missing file
// is not an error. Errors name the line, never its content.
func ReadSecrets(dir string) (map[string]string, error) {
	path := filepath.Join(dir, SecretsFile)
	b, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	out := map[string]string{}
	for i, line := range strings.Split(strings.TrimPrefix(string(b), "\ufeff"), "\n") {
		line = strings.TrimSpace(line)
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		k, v, ok := strings.Cut(line, "=")
		k = strings.TrimSpace(k)
		if !ok || !secretNameRe.MatchString(k) {
			return nil, fmt.Errorf("%s line %d: want NAME=value", path, i+1)
		}
		out[k] = strings.TrimSpace(v)
	}
	return out, nil
}

const secretsHeader = `# Secrets of this environment, read when environment.json is loaded.
# Keep this file out of git. Passwords are percent-encoded because they go
# into connection URLs.
`

// WriteSecrets adds secrets to dir/secrets.env, readable by the owner only,
// and puts the file in dir/.gitignore. Lines already there are kept.
func WriteSecrets(dir string, secrets map[string]string) error {
	if len(secrets) == 0 {
		return nil
	}
	names := make([]string, 0, len(secrets))
	for k, v := range secrets {
		if !secretNameRe.MatchString(k) || strings.ContainsAny(v, "\r\n") {
			return fmt.Errorf("secret %q cannot be stored", k)
		}
		names = append(names, k)
	}
	sort.Strings(names)
	path := filepath.Join(dir, SecretsFile)
	old, err := os.ReadFile(path)
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	var sb strings.Builder
	if len(old) == 0 {
		sb.WriteString(secretsHeader)
	} else {
		sb.WriteString(strings.TrimRight(string(old), "\r\n") + "\n")
	}
	for _, k := range names {
		sb.WriteString(k + "=" + secrets[k] + "\n")
	}
	if err := ignoreSecrets(dir); err != nil {
		return err
	}
	return writeAtomic(path, []byte(sb.String()), 0o600)
}

func ignoreSecrets(dir string) error {
	path := filepath.Join(dir, ".gitignore")
	b, err := os.ReadFile(path)
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	for _, line := range strings.Split(string(b), "\n") {
		if l := strings.TrimSpace(line); l == SecretsFile || l == "/"+SecretsFile {
			return nil
		}
	}
	if len(b) > 0 && b[len(b)-1] != '\n' {
		b = append(b, '\n')
	}
	return writeAtomic(path, append(b, SecretsFile+"\n"...), 0o644)
}

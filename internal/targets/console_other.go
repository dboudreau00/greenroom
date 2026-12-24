//go:build !windows

package targets

import "os/exec"

// HideConsole only does something on Windows.
func HideConsole(*exec.Cmd) {}

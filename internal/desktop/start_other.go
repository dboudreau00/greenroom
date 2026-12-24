//go:build !windows

package desktop

import (
	"errors"
	"os"
	"os/exec"
	"runtime"

	"github.com/dboudreau00/greenroom/internal/targets"
)

// Available reports whether there is a desktop to open windows on.
func Available() bool {
	return runtime.GOOS == "darwin" || os.Getenv("DISPLAY") != "" || os.Getenv("WAYLAND_DISPLAY") != ""
}

func browser() []string {
	if runtime.GOOS == "darwin" {
		return []string{"/usr/bin/open"}
	}
	return []string{"xdg-open"}
}

func inTerminal(argv []string) (*exec.Cmd, error) {
	if runtime.GOOS == "darwin" {
		return macTerminal(argv)
	}
	for _, t := range [][]string{{"x-terminal-emulator", "-e"}, {"gnome-terminal", "--"}, {"konsole", "-e"}, {"xfce4-terminal", "-x"}, {"kitty"}, {"alacritty", "-e"}, {"xterm", "-e"}} {
		if p, err := exec.LookPath(t[0]); err == nil {
			return exec.Command(p, append(append([]string{}, t[1:]...), argv...)...), nil
		}
	}
	return nil, errors.New("no terminal program found (looked for x-terminal-emulator, gnome-terminal, konsole, xterm and others)")
}

// macTerminal writes a script Terminal.app opens; it deletes itself first.
// Variables do not reach it, so psql and mysql ask for the password.
func macTerminal(argv []string) (*exec.Cmd, error) {
	f, err := os.CreateTemp("", "greenroom-*.command")
	if err != nil {
		return nil, err
	}
	_, err = f.WriteString("#!/bin/sh\nrm -f \"$0\"\nexec " + targets.ShellJoin(argv) + "\n")
	if cerr := f.Close(); err == nil {
		err = cerr
	}
	if err == nil {
		err = os.Chmod(f.Name(), 0o700)
	}
	if err != nil {
		os.Remove(f.Name())
		return nil, err
	}
	return exec.Command("/usr/bin/open", f.Name()), nil
}

func consoleStreams() (in, out *os.File, err error) { return os.Stdin, os.Stdout, nil }

func appPath(string) string { return "" }

func heidiSaved() []Saved { return nil }

package desktop

import (
	"errors"
	"os"
	"os/exec"
)

// ConsoleCommand is the hidden command line word that makes the greenroom
// binary run a program and keep its window open when it fails.
const ConsoleCommand = "__console"

// OpenURL opens the default browser.
func OpenURL(url string) error { return Start(Launch{Argv: append(browser(), url)}) }

// Start runs a launch and returns once the program is up.
func Start(l Launch) error {
	if len(l.Argv) == 0 {
		return errors.New("nothing to start")
	}
	var cmd *exec.Cmd
	if l.Console {
		self, err := os.Executable()
		if err != nil {
			return err
		}
		if cmd, err = inTerminal(append([]string{self, ConsoleCommand}, l.Argv...)); err != nil {
			return err
		}
	} else {
		cmd = exec.Command(l.Argv[0], l.Argv[1:]...)
	}
	if len(l.Env) > 0 {
		cmd.Env = append(os.Environ(), l.Env...)
	}
	if err := cmd.Start(); err != nil {
		return err
	}
	go cmd.Wait()
	return nil
}

//go:build windows

package targets

import (
	"os/exec"
	"syscall"
)

const createNoWindow = 0x08000000

// HideConsole keeps a helper command from flashing a console window when
// Greenroom itself has none.
func HideConsole(cmd *exec.Cmd) {
	cmd.SysProcAttr = &syscall.SysProcAttr{CreationFlags: createNoWindow}
}

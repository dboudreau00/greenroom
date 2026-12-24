package desktop

import (
	"bufio"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"os/signal"
	"strconv"
	"strings"
	"time"
)

// RunConsole runs argv in the current terminal window. When the program
// fails or ends at once, the window waits for Enter so the reason can be
// read.
func RunConsole(argv []string) int {
	if len(argv) == 0 {
		return 3
	}
	in, out, err := consoleStreams()
	if err != nil {
		return 3
	}
	// Ctrl+C belongs to the program inside, not to this wrapper.
	signal.Ignore(os.Interrupt)
	cmd := exec.Command(argv[0], argv[1:]...)
	cmd.Stdin, cmd.Stdout, cmd.Stderr = in, out, out
	start := time.Now()
	err = cmd.Run()
	code := 0
	var ee *exec.ExitError
	switch {
	case errors.As(err, &ee):
		code = ee.ExitCode()
	case err != nil:
		code = 3
		fmt.Fprintln(out, err)
	}
	if code != 0 || time.Since(start) < 2*time.Second {
		fmt.Fprintf(out, "\n%s ended with exit code %d. Press Enter to close this window.\n", argv[0], code)
		bufio.NewReader(in).ReadString('\n')
	}
	return code
}

func trimQuotes(s string) string { return strings.Trim(strings.TrimSpace(s), `"`) }

func utoa(n uint32) string { return strconv.FormatUint(uint64(n), 10) }

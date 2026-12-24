//go:build windows

package desktop

import (
	"os"
	"os/exec"
	"syscall"
	"unsafe"
)

const createNewConsole = 0x00000010

// Available reports whether there is a desktop to open windows on.
func Available() bool { return true }

func browser() []string { return []string{"rundll32.exe", "url.dll,FileProtocolHandler"} }

func inTerminal(argv []string) (*exec.Cmd, error) {
	cmd := exec.Command(argv[0], argv[1:]...)
	cmd.SysProcAttr = &syscall.SysProcAttr{CreationFlags: createNewConsole}
	return cmd, nil
}

// consoleStreams opens the new window's own streams; the process was started
// with none.
func consoleStreams() (in, out *os.File, err error) {
	if in, err = os.OpenFile("CONIN$", os.O_RDWR, 0); err != nil {
		return nil, nil, err
	}
	out, err = os.OpenFile("CONOUT$", os.O_RDWR, 0)
	return in, out, err
}

// ---- registry ----

func openKey(root syscall.Handle, path string) (syscall.Handle, bool) {
	p, err := syscall.UTF16PtrFromString(path)
	if err != nil {
		return 0, false
	}
	var h syscall.Handle
	if syscall.RegOpenKeyEx(root, p, 0, syscall.KEY_READ, &h) != nil {
		return 0, false
	}
	return h, true
}

// regString reads a string or DWORD value; name "" is the key's default.
func regString(h syscall.Handle, name string) string {
	n, err := syscall.UTF16PtrFromString(name)
	if err != nil {
		return ""
	}
	var typ uint32
	buf := make([]uint16, 1024)
	size := uint32(len(buf) * 2)
	if syscall.RegQueryValueEx(h, n, nil, &typ, (*byte)(unsafe.Pointer(&buf[0])), &size) != nil {
		return ""
	}
	switch typ {
	case syscall.REG_SZ, syscall.REG_EXPAND_SZ:
		return syscall.UTF16ToString(buf[:size/2])
	case syscall.REG_DWORD:
		return utoa(uint32(buf[0]) | uint32(buf[1])<<16)
	}
	return ""
}

func subKeys(h syscall.Handle) []string {
	var out []string
	for i := uint32(0); ; i++ {
		buf := make([]uint16, 256)
		n := uint32(len(buf))
		if syscall.RegEnumKeyEx(h, i, &buf[0], &n, nil, nil, nil, nil) != nil {
			return out
		}
		out = append(out, syscall.UTF16ToString(buf[:n]))
	}
}

func appPath(exe string) string {
	for _, root := range []syscall.Handle{syscall.HKEY_CURRENT_USER, syscall.HKEY_LOCAL_MACHINE} {
		if h, ok := openKey(root, `SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\`+exe); ok {
			v := regString(h, "")
			syscall.RegCloseKey(h)
			if v != "" {
				return trimQuotes(v)
			}
		}
	}
	return ""
}

func heidiSaved() []Saved {
	h, ok := openKey(syscall.HKEY_CURRENT_USER, `Software\HeidiSQL\Servers`)
	if !ok {
		return nil
	}
	defer syscall.RegCloseKey(h)
	return heidiWalk(h, `Software\HeidiSQL\Servers`, "", 0)
}

func heidiWalk(h syscall.Handle, path, prefix string, depth int) []Saved {
	var out []Saved
	for _, name := range subKeys(h) {
		k, ok := openKey(syscall.HKEY_CURRENT_USER, path+`\`+name)
		if !ok {
			continue
		}
		if regString(k, "Folder") == "1" {
			if depth < 5 {
				out = append(out, heidiWalk(k, path+`\`+name, prefix+name+"/", depth+1)...)
			}
		} else if s, ok := heidiSession(prefix+name, func(v string) string { return regString(k, v) }); ok {
			out = append(out, s)
		}
		syscall.RegCloseKey(k)
	}
	return out
}

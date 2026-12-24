package targets

import "regexp"

var (
	hostRe = regexp.MustCompile(`^[A-Za-z0-9_:\[][A-Za-z0-9._:%\[\]-]*$`)
	userRe = regexp.MustCompile(`^[A-Za-z0-9_][A-Za-z0-9._@\\+-]*$`)
)

// SafeHost reports whether s can be handed to a program as a host name or
// address. A leading dash would be read as an option.
func SafeHost(s string) bool { return len(s) <= 255 && hostRe.MatchString(s) }

// SafeUser is SafeHost for account names.
func SafeUser(s string) bool { return len(s) <= 128 && userRe.MatchString(s) }

package updater

import (
	"errors"
	"fmt"
	"strconv"
	"strings"
)

// Version is injected at build time via:
//
//	-ldflags "-X placement-tracker/internal/updater.Version=vX.Y.Z"
//
// Unset or development builds default to "dev".
var Version = "dev"

// ErrInvalidVersion is returned when a version string cannot be parsed as SemVer.
var ErrInvalidVersion = errors.New("invalid semantic version")

// SemVer represents a Semantic Versioning 2.0.0 version.
type SemVer struct {
	Major      int
	Minor      int
	Patch      int
	PreRelease string
	Build      string
	Raw        string
}

// String returns the normalized "vMAJOR.MINOR.PATCH[-PRERELEASE][+BUILD]" representation.
func (v SemVer) String() string {
	s := fmt.Sprintf("v%d.%d.%d", v.Major, v.Minor, v.Patch)
	if v.PreRelease != "" {
		s += "-" + v.PreRelease
	}
	if v.Build != "" {
		s += "+" + v.Build
	}
	return s
}

// IsDevVersion reports whether v represents a local/development build rather than a release tag.
func IsDevVersion(v string) bool {
	trimmed := strings.ToLower(strings.TrimSpace(v))
	if trimmed == "" || trimmed == "dev" || trimmed == "devel" || trimmed == "(devel)" {
		return true
	}
	_, err := ParseVersion(v)
	return err != nil
}

// ParseVersion parses a semantic version string with an optional leading "v" or "V".
// Supports MAJOR.MINOR.PATCH[-PRERELEASE][+BUILD] and MAJOR.MINOR[-PRERELEASE][+BUILD].
func ParseVersion(raw string) (SemVer, error) {
	s := strings.TrimSpace(raw)
	if s == "" {
		return SemVer{}, fmt.Errorf("%w: empty string", ErrInvalidVersion)
	}
	normalized := strings.TrimPrefix(strings.TrimPrefix(s, "v"), "V")

	var build string
	if idx := strings.IndexByte(normalized, '+'); idx >= 0 {
		build = normalized[idx+1:]
		if build == "" {
			return SemVer{}, fmt.Errorf("%w: empty build metadata in %q", ErrInvalidVersion, raw)
		}
		normalized = normalized[:idx]
	}

	var pre string
	if idx := strings.IndexByte(normalized, '-'); idx >= 0 {
		pre = normalized[idx+1:]
		if pre == "" {
			return SemVer{}, fmt.Errorf("%w: empty prerelease in %q", ErrInvalidVersion, raw)
		}
		normalized = normalized[:idx]
	}

	parts := strings.Split(normalized, ".")
	if len(parts) < 2 || len(parts) > 3 {
		return SemVer{}, fmt.Errorf("%w: %q", ErrInvalidVersion, raw)
	}

	nums := make([]int, 3)
	for i, p := range parts {
		if p == "" || !isDigits(p) {
			return SemVer{}, fmt.Errorf("%w: non-numeric core segment %q in %q", ErrInvalidVersion, p, raw)
		}
		if len(p) > 1 && p[0] == '0' {
			return SemVer{}, fmt.Errorf("%w: leading zero in %q", ErrInvalidVersion, raw)
		}
		n, err := strconv.Atoi(p)
		if err != nil || n < 0 {
			return SemVer{}, fmt.Errorf("%w: invalid number in %q", ErrInvalidVersion, raw)
		}
		nums[i] = n
	}

	if pre != "" {
		for _, id := range strings.Split(pre, ".") {
			if id == "" {
				return SemVer{}, fmt.Errorf("%w: empty prerelease identifier in %q", ErrInvalidVersion, raw)
			}
			if isDigits(id) && len(id) > 1 && id[0] == '0' {
				return SemVer{}, fmt.Errorf("%w: leading zero in numeric prerelease %q", ErrInvalidVersion, raw)
			}
		}
	}

	return SemVer{
		Major:      nums[0],
		Minor:      nums[1],
		Patch:      nums[2],
		PreRelease: pre,
		Build:      build,
		Raw:        s,
	}, nil
}

// Compare compares two semantic versions according to SemVer 2.0.0 precedence.
// Returns -1 if a < b, 0 if a == b, and 1 if a > b. Build metadata is ignored.
func Compare(a, b SemVer) int {
	if a.Major != b.Major {
		return cmpInt(a.Major, b.Major)
	}
	if a.Minor != b.Minor {
		return cmpInt(a.Minor, b.Minor)
	}
	if a.Patch != b.Patch {
		return cmpInt(a.Patch, b.Patch)
	}

	// Normal version has higher precedence than pre-release.
	if a.PreRelease == "" && b.PreRelease == "" {
		return 0
	}
	if a.PreRelease == "" {
		return 1
	}
	if b.PreRelease == "" {
		return -1
	}

	aIDs := strings.Split(a.PreRelease, ".")
	bIDs := strings.Split(b.PreRelease, ".")
	minLen := len(aIDs)
	if len(bIDs) < minLen {
		minLen = len(bIDs)
	}
	for i := 0; i < minLen; i++ {
		if aIDs[i] == bIDs[i] {
			continue
		}
		aNum, aIsNum := parseUint(aIDs[i])
		bNum, bIsNum := parseUint(bIDs[i])
		switch {
		case aIsNum && bIsNum:
			if aNum < bNum {
				return -1
			}
			return 1
		case aIsNum && !bIsNum:
			// Numeric identifiers always have lower precedence than non-numeric.
			return -1
		case !aIsNum && bIsNum:
			return 1
		default:
			if aIDs[i] < bIDs[i] {
				return -1
			}
			return 1
		}
	}
	return cmpInt(len(aIDs), len(bIDs))
}

// CompareStrings parses two version strings and returns Compare(a, b).
func CompareStrings(a, b string) (int, error) {
	va, err := ParseVersion(a)
	if err != nil {
		return 0, err
	}
	vb, err := ParseVersion(b)
	if err != nil {
		return 0, err
	}
	return Compare(va, vb), nil
}

// IsNewer reports whether candidate represents a strictly newer version than current.
func IsNewer(current, candidate string) (bool, error) {
	cmp, err := CompareStrings(candidate, current)
	if err != nil {
		return false, err
	}
	return cmp > 0, nil
}

func isDigits(s string) bool {
	if s == "" {
		return false
	}
	for i := 0; i < len(s); i++ {
		if s[i] < '0' || s[i] > '9' {
			return false
		}
	}
	return true
}

func parseUint(s string) (uint64, bool) {
	if !isDigits(s) {
		return 0, false
	}
	v, err := strconv.ParseUint(s, 10, 64)
	if err != nil {
		return 0, false
	}
	return v, true
}

func cmpInt(a, b int) int {
	if a < b {
		return -1
	}
	if a > b {
		return 1
	}
	return 0
}

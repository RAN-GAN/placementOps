package updater

import "testing"

func TestParseVersion(t *testing.T) {
	tests := []struct {
		raw       string
		wantMajor int
		wantMinor int
		wantPatch int
		wantPre   string
		wantBuild string
		wantErr   bool
	}{
		{raw: "v1.2.3", wantMajor: 1, wantMinor: 2, wantPatch: 3},
		{raw: "1.2.3", wantMajor: 1, wantMinor: 2, wantPatch: 3},
		{raw: "V2.0", wantMajor: 2, wantMinor: 0, wantPatch: 0},
		{raw: "v1.0.0-alpha.1+build.42", wantMajor: 1, wantMinor: 0, wantPatch: 0, wantPre: "alpha.1", wantBuild: "build.42"},
		{raw: "", wantErr: true},
		{raw: "dev", wantErr: true},
		{raw: "v01.2.3", wantErr: true},
		{raw: "v1.2.3-", wantErr: true},
		{raw: "v1.2.3+", wantErr: true},
		{raw: "v1.2.3-01", wantErr: true},
	}

	for _, tc := range tests {
		got, err := ParseVersion(tc.raw)
		if tc.wantErr {
			if err == nil {
				t.Fatalf("ParseVersion(%q) expected error, got %+v", tc.raw, got)
			}
			continue
		}
		if err != nil {
			t.Fatalf("ParseVersion(%q) unexpected error: %v", tc.raw, err)
		}
		if got.Major != tc.wantMajor || got.Minor != tc.wantMinor || got.Patch != tc.wantPatch ||
			got.PreRelease != tc.wantPre || got.Build != tc.wantBuild {
			t.Fatalf("ParseVersion(%q) = %+v, unexpected fields", tc.raw, got)
		}
	}
}

func TestCompareAndIsNewer(t *testing.T) {
	ordered := []string{
		"v1.0.0-alpha",
		"v1.0.0-alpha.1",
		"v1.0.0-alpha.beta",
		"v1.0.0-beta",
		"v1.0.0-beta.2",
		"v1.0.0-beta.11",
		"v1.0.0-rc.1",
		"v1.0.0",
		"v1.0.1",
		"v1.2.0",
		"v2.0.0",
	}

	for i := 0; i < len(ordered); i++ {
		for j := 0; j < len(ordered); j++ {
			cmp, err := CompareStrings(ordered[i], ordered[j])
			if err != nil {
				t.Fatalf("CompareStrings(%q, %q) err: %v", ordered[i], ordered[j], err)
			}
			want := 0
			if i < j {
				want = -1
			} else if i > j {
				want = 1
			}
			if cmp != want {
				t.Fatalf("CompareStrings(%q, %q) = %d, want %d", ordered[i], ordered[j], cmp, want)
			}

			newer, err := IsNewer(ordered[i], ordered[j])
			if err != nil {
				t.Fatalf("IsNewer(%q, %q) err: %v", ordered[i], ordered[j], err)
			}
			if newer != (j > i) {
				t.Fatalf("IsNewer(%q, %q) = %v, want %v", ordered[i], ordered[j], newer, j > i)
			}
		}
	}

	// Build metadata must not affect precedence.
	cmp, err := CompareStrings("v1.0.0+001", "v1.0.0+999")
	if err != nil || cmp != 0 {
		t.Fatalf("expected build metadata to be ignored, got cmp=%d err=%v", cmp, err)
	}
}

func TestIsDevVersion(t *testing.T) {
	if !IsDevVersion("dev") || !IsDevVersion("") || !IsDevVersion("(devel)") || !IsDevVersion("abc123") {
		t.Fatalf("expected dev strings to report true")
	}
	if IsDevVersion("v1.0.0") || IsDevVersion("1.2.3-rc.1") {
		t.Fatalf("expected semver strings to report false")
	}
}

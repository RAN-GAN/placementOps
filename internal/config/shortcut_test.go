package config

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestSyncShortcutsInHomeUpdatesExistingOnly(t *testing.T) {
	home := t.TempDir()
	desktopDir := filepath.Join(home, "Desktop")
	if err := os.MkdirAll(desktopDir, 0755); err != nil {
		t.Fatalf("MkdirAll: %v", err)
	}

	// Only create Desktop shortcut; app menu shortcut does not exist and must not be created.
	desktopFile := filepath.Join(desktopDir, "PlacementOps.desktop")
	if err := os.WriteFile(desktopFile, []byte("Exec=xdg-open http://placement.localhost:8080\n"), 0755); err != nil {
		t.Fatalf("WriteFile: %v", err)
	}

	syncShortcutsInHome(home, "linux", "http://placement.localhost")

	got, err := os.ReadFile(desktopFile)
	if err != nil {
		t.Fatalf("ReadFile: %v", err)
	}
	if !strings.Contains(string(got), "Exec=xdg-open http://placement.localhost\n") {
		t.Fatalf("expected updated URL in desktop shortcut, got:\n%s", string(got))
	}

	appMenu := filepath.Join(home, ".local", "share", "applications", "placementops.desktop")
	if _, err := os.Stat(appMenu); !os.IsNotExist(err) {
		t.Fatalf("expected non-existent app menu file to remain absent, got err=%v", err)
	}
}

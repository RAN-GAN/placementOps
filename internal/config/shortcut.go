package config

import (
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"strings"
)

// SyncExistingShortcuts updates any previously created PlacementOps desktop/app
// shortcuts to point at targetURL so shortcuts never go stale if the port changes.
func SyncExistingShortcuts(targetURL string) {
	targetURL = strings.TrimSpace(targetURL)
	if targetURL == "" {
		return
	}
	home, err := os.UserHomeDir()
	if err != nil || home == "" {
		return
	}
	syncShortcutsInHome(home, runtime.GOOS, targetURL)
}

func syncShortcutsInHome(home, goos, targetURL string) {
	switch goos {
	case "linux":
		paths := []string{
			filepath.Join(home, ".local", "share", "applications", "placementops.desktop"),
			filepath.Join(home, "Desktop", "PlacementOps.desktop"),
		}
		content := fmt.Sprintf(`[Desktop Entry]
Version=1.0
Type=Application
Name=PlacementOps
Comment=Local-first campus placement tracker and resume workspace
Exec=xdg-open %s
Terminal=false
Categories=Office;Utility;
`, targetURL)
		for _, p := range paths {
			if _, err := os.Stat(p); err == nil {
				_ = os.WriteFile(p, []byte(content), 0755)
			}
		}
	case "darwin":
		p := filepath.Join(home, "Desktop", "PlacementOps.webloc")
		if _, err := os.Stat(p); err == nil {
			content := fmt.Sprintf(`<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>URL</key>
  <string>%s</string>
</dict>
</plist>
`, targetURL)
			_ = os.WriteFile(p, []byte(content), 0644)
		}
	case "windows":
		content := fmt.Sprintf("[InternetShortcut]\r\nURL=%s\r\n", targetURL)
		candidates := []string{
			filepath.Join(home, "Desktop", "PlacementOps.url"),
			filepath.Join(home, "OneDrive", "Desktop", "PlacementOps.url"),
		}
		if appData := strings.TrimSpace(os.Getenv("APPDATA")); appData != "" {
			candidates = append(candidates, filepath.Join(appData, "Microsoft", "Windows", "Start Menu", "Programs", "PlacementOps.url"))
		}
		for _, p := range candidates {
			if _, err := os.Stat(p); err == nil {
				_ = os.WriteFile(p, []byte(content), 0644)
			}
		}
	}
}

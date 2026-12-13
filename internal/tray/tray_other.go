//go:build !windows && !linux

package tray

import (
	"os/exec"
	"runtime"
	"strings"
)

func startPlatformTray(opts Options) func() {
	_ = opts
	return func() {}
}

func openBrowser(url string) {
	u := strings.TrimSpace(url)
	if u == "" {
		return
	}
	if runtime.GOOS == "darwin" {
		_ = exec.Command("open", u).Start()
	}
}

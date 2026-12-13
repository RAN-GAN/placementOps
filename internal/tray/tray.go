package tray

import "strings"

// Options configures the PlacementOps system tray icon.
type Options struct {
	Title     string
	Tooltip   string
	WebURL    string
	OnOpenWeb func(url string)
	OnQuit    func()
}

func (o Options) normalized() Options {
	if strings.TrimSpace(o.Title) == "" {
		o.Title = "PlacementOps"
	}
	if strings.TrimSpace(o.Tooltip) == "" {
		if strings.TrimSpace(o.WebURL) != "" {
			o.Tooltip = o.Title + " — " + strings.TrimSpace(o.WebURL)
		} else {
			o.Tooltip = o.Title
		}
	}
	if o.OnOpenWeb == nil {
		o.OnOpenWeb = openBrowser
	}
	return o
}

// Start launches the OS system tray icon if supported in the current desktop
// session, returning an idempotent cleanup function.
func Start(opts Options) func() {
	return startPlatformTray(opts.normalized())
}

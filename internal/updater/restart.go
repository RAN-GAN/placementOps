package updater

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"
)

const (
	// DefaultCheckInterval is the periodic interval used by background auto-updates.
	DefaultCheckInterval = 6 * time.Hour
	// DefaultInitialDelay delays the first background check after server startup.
	DefaultInitialDelay = 10 * time.Second
)

// RestartOptions controls how the updated executable is relaunched.
type RestartOptions struct {
	ExecutablePath string
	Args           []string
	Env            []string
	BeforeRestart  func() error
	DryRun         bool
}

// Relaunch runs BeforeRestart (to flush databases/close servers) and then
// replaces/restarts the application process using the updated executable.
func Relaunch(opts RestartOptions) error {
	exePath := strings.TrimSpace(opts.ExecutablePath)
	if exePath == "" {
		var err error
		exePath, err = ResolveExecutable()
		if err != nil {
			return err
		}
	}

	args := opts.Args
	if args == nil && len(os.Args) > 1 {
		args = os.Args[1:]
	}
	env := opts.Env
	if env == nil {
		env = os.Environ()
	}

	if opts.BeforeRestart != nil {
		if err := opts.BeforeRestart(); err != nil {
			return fmt.Errorf("pre-restart cleanup failed: %w", err)
		}
	}

	if opts.DryRun {
		return nil
	}

	return relaunchProcess(exePath, args, env)
}

// AutoUpdateConfig configures automatic checking, verification, installation, and relaunch.
type AutoUpdateConfig struct {
	CurrentVersion    string
	Owner             string
	Repo              string
	APIBaseURL        string
	HTTPClient        *http.Client
	AllowInsecureHTTP bool
	IncludePrerelease bool
	AllowDev          bool
	RequireChecksum   bool
	TargetPath        string
	InitialDelay      time.Duration
	CheckInterval     time.Duration
	OnLog             func(format string, args ...any)
	OnUpdateInstalled func(res *CheckResult)
}

// ApplyResult summarizes a check-and-install pass.
type ApplyResult struct {
	Check     *CheckResult
	Installed bool
	Skipped   string
}

// AutoUpdater checks GitHub Releases on a schedule and applies verified updates
// without modifying any user data files.
type AutoUpdater struct {
	cfg        AutoUpdateConfig
	checker    *Checker
	downloader *Downloader
}

// NewAutoUpdater creates an AutoUpdater from cfg.
func NewAutoUpdater(cfg AutoUpdateConfig) *AutoUpdater {
	if strings.TrimSpace(cfg.CurrentVersion) == "" {
		cfg.CurrentVersion = Version
	}
	if cfg.CheckInterval <= 0 {
		cfg.CheckInterval = DefaultCheckInterval
	}
	if cfg.InitialDelay < 0 {
		cfg.InitialDelay = 0
	}
	checker := NewChecker(CheckerConfig{
		Owner:             cfg.Owner,
		Repo:              cfg.Repo,
		APIBaseURL:        cfg.APIBaseURL,
		HTTPClient:        cfg.HTTPClient,
		IncludePrerelease: cfg.IncludePrerelease,
		AllowDev:          cfg.AllowDev,
	})
	downloader := NewDownloader(DownloadConfig{
		HTTPClient:        cfg.HTTPClient,
		AllowInsecureHTTP: cfg.AllowInsecureHTTP,
	})
	return &AutoUpdater{
		cfg:        cfg,
		checker:    checker,
		downloader: downloader,
	}
}

// DisabledByEnv reports whether auto-updates are disabled via PLACEMENT_NO_AUTO_UPDATE.
func DisabledByEnv() bool {
	v := strings.ToLower(strings.TrimSpace(os.Getenv("PLACEMENT_NO_AUTO_UPDATE")))
	return v == "1" || v == "true" || v == "yes"
}

// IntervalFromEnv reads PLACEMENT_UPDATE_INTERVAL if set, or returns DefaultCheckInterval.
func IntervalFromEnv() time.Duration {
	raw := strings.TrimSpace(os.Getenv("PLACEMENT_UPDATE_INTERVAL"))
	if raw == "" {
		return DefaultCheckInterval
	}
	d, err := time.ParseDuration(raw)
	if err != nil || d <= 0 {
		return DefaultCheckInterval
	}
	return d
}

// CheckAndInstall performs one check -> download -> SHA256 verify -> atomic replace cycle.
func (u *AutoUpdater) CheckAndInstall(ctx context.Context) (*ApplyResult, error) {
	if ctx == nil {
		ctx = context.Background()
	}

	targetPath := strings.TrimSpace(u.cfg.TargetPath)
	if targetPath == "" {
		var err error
		targetPath, err = ResolveExecutable()
		if err != nil {
			return nil, err
		}
	}

	if err := CanReplaceExecutable(targetPath); err != nil {
		return &ApplyResult{Skipped: err.Error()}, err
	}

	checkRes, err := u.checker.Check(ctx, u.cfg.CurrentVersion)
	if err != nil {
		if errors.Is(err, ErrNoReleases) {
			return &ApplyResult{Skipped: "no published releases yet"}, nil
		}
		return nil, err
	}
	if !checkRes.UpdateAvailable {
		return &ApplyResult{Check: checkRes}, nil
	}
	if checkRes.Asset == nil {
		return &ApplyResult{Check: checkRes}, ErrAssetNotFound
	}
	if u.cfg.RequireChecksum && checkRes.ChecksumAsset == nil {
		return &ApplyResult{Check: checkRes}, fmt.Errorf("%w: release %s has no checksum asset", ErrChecksumNotFound, checkRes.LatestVersion)
	}

	stagingDir, err := os.MkdirTemp("", "placement-updater-*")
	if err != nil {
		return nil, fmt.Errorf("creating staging directory: %w", err)
	}
	defer os.RemoveAll(stagingDir)

	var expectedSHA string
	if checkRes.ChecksumAsset != nil {
		checksumBytes, err := u.downloader.DownloadBytes(ctx, checkRes.ChecksumAsset.BrowserDownloadURL, DefaultMaxChecksumBytes)
		if err != nil {
			return &ApplyResult{Check: checkRes}, fmt.Errorf("downloading checksums: %w", err)
		}
		expectedSHA, err = ParseChecksum(string(checksumBytes), checkRes.Asset.Name)
		if err != nil {
			return &ApplyResult{Check: checkRes}, fmt.Errorf("parsing checksum for %s: %w", checkRes.Asset.Name, err)
		}
	}

	downloadedPath, err := u.downloader.DownloadAsset(ctx, checkRes.Asset.BrowserDownloadURL, stagingDir, checkRes.Asset.Size)
	if err != nil {
		return &ApplyResult{Check: checkRes}, err
	}

	if expectedSHA != "" {
		if err := VerifyFileSHA256(downloadedPath, expectedSHA); err != nil {
			return &ApplyResult{Check: checkRes}, err
		}
	}

	if _, err := Install(InstallOptions{
		DownloadedPath: downloadedPath,
		AssetName:      checkRes.Asset.Name,
		TargetPath:     filepath.Clean(targetPath),
	}); err != nil {
		return &ApplyResult{Check: checkRes}, err
	}

	return &ApplyResult{
		Check:     checkRes,
		Installed: true,
	}, nil
}

// RunLoop runs periodic update checks until ctx is cancelled or an update is installed.
// When an update is installed, OnUpdateInstalled is invoked and the loop returns.
func (u *AutoUpdater) RunLoop(ctx context.Context) {
	if DisabledByEnv() {
		return
	}
	if IsDevVersion(u.cfg.CurrentVersion) && !u.cfg.AllowDev {
		return
	}

	if u.cfg.InitialDelay > 0 {
		timer := time.NewTimer(u.cfg.InitialDelay)
		select {
		case <-ctx.Done():
			timer.Stop()
			return
		case <-timer.C:
		}
	}

	if u.tryOnce(ctx) {
		return
	}

	ticker := time.NewTicker(u.cfg.CheckInterval)
	defer ticker.Stop()

	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			if u.tryOnce(ctx) {
				return
			}
		}
	}
}

func (u *AutoUpdater) tryOnce(ctx context.Context) bool {
	checkCtx, cancel := context.WithTimeout(ctx, 5*time.Minute)
	defer cancel()

	res, err := u.CheckAndInstall(checkCtx)
	if err != nil {
		if errors.Is(err, ErrNotWritable) {
			u.log("Auto-update skipped: %v", err)
			return true // Stop polling when binary path is not writable (e.g. non-root container).
		}
		if ctx.Err() == nil {
			u.log("Auto-update check failed: %v", err)
		}
		return false
	}
	if res != nil && res.Installed {
		u.log("Installed update %s -> %s", res.Check.CurrentVersion, res.Check.LatestVersion)
		if u.cfg.OnUpdateInstalled != nil {
			u.cfg.OnUpdateInstalled(res.Check)
		}
		return true
	}
	return false
}

func (u *AutoUpdater) log(format string, args ...any) {
	if u.cfg.OnLog != nil {
		u.cfg.OnLog(format, args...)
	}
}

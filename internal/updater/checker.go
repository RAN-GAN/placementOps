package updater

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"runtime"
	"strings"
	"time"
)

const (
	// DefaultOwner and DefaultRepo identify the GitHub repository hosting releases.
	DefaultOwner      = "RAN-GAN"
	DefaultRepo       = "placementOps"
	DefaultAPIBaseURL = "https://api.github.com"

	maxAPIResponseBytes = 4 << 20 // 4 MiB
)

var (
	// ErrNoReleases indicates the repository has no published releases yet.
	ErrNoReleases = errors.New("no published releases found")
	// ErrAssetNotFound indicates the release has no binary or archive for the current OS/arch.
	ErrAssetNotFound = errors.New("no compatible release asset found for platform")
)

// ReleaseAsset describes a single downloadable asset attached to a GitHub release.
type ReleaseAsset struct {
	Name               string `json:"name"`
	BrowserDownloadURL string `json:"browser_download_url"`
	Size               int64  `json:"size"`
	ContentType        string `json:"content_type"`
}

// ReleaseInfo models the relevant subset of GitHub's Releases API response.
type ReleaseInfo struct {
	TagName     string         `json:"tag_name"`
	Name        string         `json:"name"`
	Body        string         `json:"body"`
	HTMLURL     string         `json:"html_url"`
	Draft       bool           `json:"draft"`
	Prerelease  bool           `json:"prerelease"`
	PublishedAt time.Time      `json:"published_at"`
	Assets      []ReleaseAsset `json:"assets"`
}

// CheckResult captures the outcome of comparing the current version against GitHub releases.
type CheckResult struct {
	CurrentVersion  string
	LatestVersion   string
	UpdateAvailable bool
	IsDevBuild      bool
	Release         *ReleaseInfo
	Asset           *ReleaseAsset
	ChecksumAsset   *ReleaseAsset
}

// CheckerConfig configures GitHub release discovery.
type CheckerConfig struct {
	Owner             string
	Repo              string
	APIBaseURL        string
	HTTPClient        *http.Client
	IncludePrerelease bool
	AllowDev          bool
	OS                string
	Arch              string
	BinaryPrefix      string
}

// Checker queries GitHub Releases to check for newer versions.
type Checker struct {
	owner             string
	repo              string
	apiBaseURL        string
	httpClient        *http.Client
	includePrerelease bool
	allowDev          bool
	goos              string
	goarch            string
	binaryPrefix      string
}

// NewChecker creates a release checker with sensible defaults.
func NewChecker(cfg CheckerConfig) *Checker {
	owner := strings.TrimSpace(cfg.Owner)
	repo := strings.TrimSpace(cfg.Repo)
	if envRepo := strings.TrimSpace(os.Getenv("PLACEMENT_UPDATE_REPO")); envRepo != "" {
		if parts := strings.SplitN(envRepo, "/", 2); len(parts) == 2 && parts[0] != "" && parts[1] != "" {
			if owner == "" {
				owner = parts[0]
			}
			if repo == "" {
				repo = parts[1]
			}
		}
	}
	if owner == "" {
		owner = DefaultOwner
	}
	if repo == "" {
		repo = DefaultRepo
	}
	baseURL := strings.TrimRight(strings.TrimSpace(cfg.APIBaseURL), "/")
	if baseURL == "" {
		baseURL = DefaultAPIBaseURL
	}
	client := cfg.HTTPClient
	if client == nil {
		client = &http.Client{Timeout: 15 * time.Second}
	}
	goos := strings.TrimSpace(cfg.OS)
	if goos == "" {
		goos = runtime.GOOS
	}
	goarch := strings.TrimSpace(cfg.Arch)
	if goarch == "" {
		goarch = runtime.GOARCH
	}
	prefix := strings.TrimSpace(cfg.BinaryPrefix)
	if prefix == "" {
		prefix = "placementOps"
	}
	return &Checker{
		owner:             owner,
		repo:              repo,
		apiBaseURL:        baseURL,
		httpClient:        client,
		includePrerelease: cfg.IncludePrerelease,
		allowDev:          cfg.AllowDev,
		goos:              goos,
		goarch:            goarch,
		binaryPrefix:      prefix,
	}
}

// Check queries GitHub Releases and determines whether a newer release is available.
func (c *Checker) Check(ctx context.Context, currentVersion string) (*CheckResult, error) {
	if ctx == nil {
		ctx = context.Background()
	}
	cur := strings.TrimSpace(currentVersion)
	if cur == "" {
		cur = Version
	}

	release, err := c.fetchLatestRelease(ctx)
	if err != nil {
		return nil, err
	}

	result := &CheckResult{
		CurrentVersion: cur,
		LatestVersion:  release.TagName,
		IsDevBuild:     IsDevVersion(cur),
		Release:        release,
		Asset:          c.matchPlatformAsset(release.Assets),
	}
	if result.Asset != nil {
		result.ChecksumAsset = matchChecksumAsset(release.Assets, result.Asset.Name)
	}

	if result.IsDevBuild {
		if c.allowDev {
			// Dev builds only report an update when explicitly forced/allowed.
			_, parseErr := ParseVersion(release.TagName)
			result.UpdateAvailable = parseErr == nil
		}
		return result, nil
	}

	newer, err := IsNewer(cur, release.TagName)
	if err != nil {
		return nil, fmt.Errorf("comparing versions (%s vs %s): %w", cur, release.TagName, err)
	}
	result.UpdateAvailable = newer
	return result, nil
}

func (c *Checker) fetchLatestRelease(ctx context.Context) (*ReleaseInfo, error) {
	if !c.includePrerelease {
		endpoint := fmt.Sprintf("%s/repos/%s/%s/releases/latest", c.apiBaseURL, c.owner, c.repo)
		var rel ReleaseInfo
		if err := c.getJSON(ctx, endpoint, &rel); err != nil {
			return nil, err
		}
		if rel.Draft {
			return nil, ErrNoReleases
		}
		return &rel, nil
	}

	endpoint := fmt.Sprintf("%s/repos/%s/%s/releases?per_page=20", c.apiBaseURL, c.owner, c.repo)
	var releases []ReleaseInfo
	if err := c.getJSON(ctx, endpoint, &releases); err != nil {
		return nil, err
	}

	var best *ReleaseInfo
	var bestVer SemVer
	for i := range releases {
		rel := &releases[i]
		if rel.Draft {
			continue
		}
		v, err := ParseVersion(rel.TagName)
		if err != nil {
			continue
		}
		if best == nil || Compare(v, bestVer) > 0 {
			best = rel
			bestVer = v
		}
	}
	if best == nil {
		return nil, ErrNoReleases
	}
	return best, nil
}

func (c *Checker) getJSON(ctx context.Context, endpoint string, out any) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return err
	}
	req.Header.Set("Accept", "application/vnd.github+json")
	req.Header.Set("User-Agent", "placement-updater/"+Version)

	resp, err := c.httpClient.Do(req)
	if err != nil {
		return fmt.Errorf("github release check failed: %w", err)
	}
	defer resp.Body.Close()

	body, err := io.ReadAll(io.LimitReader(resp.Body, maxAPIResponseBytes))
	if err != nil {
		return fmt.Errorf("reading github response: %w", err)
	}

	if resp.StatusCode == http.StatusNotFound {
		return ErrNoReleases
	}
	if resp.StatusCode == http.StatusForbidden || resp.StatusCode == http.StatusTooManyRequests {
		if resp.Header.Get("X-RateLimit-Remaining") == "0" || resp.StatusCode == http.StatusTooManyRequests {
			return fmt.Errorf("github API rate limit exceeded (status %d)", resp.StatusCode)
		}
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return fmt.Errorf("github API returned %d: %s", resp.StatusCode, strings.TrimSpace(string(body)))
	}

	if err := json.Unmarshal(body, out); err != nil {
		return fmt.Errorf("decoding github release JSON: %w", err)
	}
	return nil
}

func (c *Checker) matchPlatformAsset(assets []ReleaseAsset) *ReleaseAsset {
	osTokens := osAliases(c.goos)
	archTokens := archAliases(c.goarch)
	prefixes := []string{strings.ToLower(c.binaryPrefix)}
	if prefixes[0] != "placement" {
		prefixes = append(prefixes, "placement")
	}

	bestScore := -1
	var best *ReleaseAsset

	for i := range assets {
		a := &assets[i]
		lower := strings.ToLower(a.Name)
		if isChecksumOrSignatureFile(lower) {
			continue
		}
		matchedPrefix := ""
		prefixBonus := 0
		for idx, p := range prefixes {
			if strings.Contains(lower, p) {
				matchedPrefix = p
				if idx == 0 {
					prefixBonus = 1000
				}
				break
			}
		}
		if matchedPrefix == "" {
			continue
		}
		if !containsAnyToken(lower, osTokens) || !containsAnyToken(lower, archTokens) {
			continue
		}

		// Prefer native raw binary matching Makefile naming (`placementOps-<os>-<arch>[.exe]`),
		// with fallback to legacy `placement-<os>-<arch>` and tar.gz / zip archives.
		score := 1
		exactRaw := fmt.Sprintf("%s-%s-%s", matchedPrefix, c.goos, c.goarch)
		if c.goos == "windows" {
			exactRaw += ".exe"
		}
		switch {
		case lower == exactRaw:
			score = 100
		case c.goos == "windows" && strings.HasSuffix(lower, ".exe"):
			score = 80
		case c.goos != "windows" && !strings.HasSuffix(lower, ".tar.gz") && !strings.HasSuffix(lower, ".tgz") && !strings.HasSuffix(lower, ".zip") && !strings.HasSuffix(lower, ".exe"):
			score = 70
		case strings.HasSuffix(lower, ".tar.gz") || strings.HasSuffix(lower, ".tgz"):
			score = 50
		case strings.HasSuffix(lower, ".zip"):
			score = 40
		}
		score += prefixBonus

		if score > bestScore {
			bestScore = score
			best = a
		}
	}
	return best
}

func matchChecksumAsset(assets []ReleaseAsset, assetName string) *ReleaseAsset {
	targetLower := strings.ToLower(assetName)
	candidates := []string{
		targetLower + ".sha256",
		targetLower + ".sha256sum",
		"checksums.txt",
		"sha256sums.txt",
		"sha256sums",
		"checksums.sha256",
	}
	for _, want := range candidates {
		for i := range assets {
			if strings.ToLower(assets[i].Name) == want {
				return &assets[i]
			}
		}
	}
	for i := range assets {
		lower := strings.ToLower(assets[i].Name)
		if strings.Contains(lower, "sha256") || strings.Contains(lower, "checksum") {
			return &assets[i]
		}
	}
	return nil
}

func isChecksumOrSignatureFile(lowerName string) bool {
	for _, suffix := range []string{".sha256", ".sha256sum", ".sha512", ".sig", ".asc", ".pem", ".txt", ".json"} {
		if strings.HasSuffix(lowerName, suffix) {
			return true
		}
	}
	return strings.Contains(lowerName, "checksum") || strings.Contains(lowerName, "sha256sum")
}

func osAliases(goos string) []string {
	switch strings.ToLower(goos) {
	case "darwin":
		return []string{"darwin", "macos", "osx"}
	case "windows":
		return []string{"windows", "win"}
	default:
		return []string{strings.ToLower(goos)}
	}
}

func archAliases(goarch string) []string {
	switch strings.ToLower(goarch) {
	case "amd64":
		return []string{"amd64", "x86_64", "x64"}
	case "arm64":
		return []string{"arm64", "aarch64"}
	case "386":
		return []string{"386", "i386", "x86"}
	default:
		return []string{strings.ToLower(goarch)}
	}
}

func containsAnyToken(name string, tokens []string) bool {
	for _, tok := range tokens {
		if tok != "" && strings.Contains(name, tok) {
			return true
		}
	}
	return false
}

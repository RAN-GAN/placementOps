package codinglab

import (
	"archive/tar"
	"bytes"
	"compress/gzip"
	"context"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"path"
	"path/filepath"
	"sort"
	"strings"
	"time"
)

const (
	// DefaultChallengesBaseURL points at the GitHub Pages bundle built by pages.yml.
	DefaultChallengesBaseURL = "https://ran-gan.github.io/placementOps/challenges"

	challengesArchiveFile  = "challenges.tar.gz"
	challengesChecksumFile = "challenges.sha256"
	challengesStateFile    = ".challenges-sha256"
	challengesManagedFile  = ".challenges-managed.json"

	maxChecksumBytes  = 4 * 1024
	maxArchiveBytes   = 10 * 1024 * 1024
	maxExtractedFile  = 2 * 1024 * 1024
	maxExtractedTotal = 20 * 1024 * 1024
	maxArchiveEntries = 1000
)

// SyncConfig configures dynamic challenge bundle synchronization.
type SyncConfig struct {
	DataDir    string
	BaseURL    string
	HTTPClient *http.Client
	Force      bool
}

// SyncResult describes the outcome of a challenge bundle sync attempt.
type SyncResult struct {
	Updated  bool   `json:"updated"`
	UpToDate bool   `json:"up_to_date"`
	Count    int    `json:"count"`
	Added    int    `json:"added,omitempty"`
	Replaced int    `json:"replaced,omitempty"`
	Skipped  int    `json:"skipped,omitempty"`
	SHA256   string `json:"sha256"`
	Dir      string `json:"dir,omitempty"`
}

// ChallengesBaseURL returns CODINGLAB_CHALLENGES_URL if set, otherwise DefaultChallengesBaseURL.
func ChallengesBaseURL() string {
	if env := strings.TrimSpace(os.Getenv("CODINGLAB_CHALLENGES_URL")); env != "" {
		return strings.TrimRight(env, "/")
	}
	return DefaultChallengesBaseURL
}

// SyncChallenges downloads, SHA256-verifies, validates, and atomically installs
// the remote challenges.tar.gz bundle into <DataDir>/challenges.
func SyncChallenges(ctx context.Context, cfg SyncConfig) (*SyncResult, error) {
	dataDir := strings.TrimSpace(cfg.DataDir)
	if dataDir == "" {
		return nil, errors.New("data directory is required for challenge sync")
	}
	baseURL := strings.TrimRight(strings.TrimSpace(cfg.BaseURL), "/")
	if baseURL == "" {
		baseURL = ChallengesBaseURL()
	}
	if err := validateSyncBaseURL(baseURL); err != nil {
		return nil, err
	}

	client := cfg.HTTPClient
	if client == nil {
		client = &http.Client{Timeout: 30 * time.Second}
	}

	// Protect developer source checkouts from having local challenges/ replaced by the remote bundle.
	if _, statErr := os.Stat(filepath.Join(dataDir, "go.mod")); statErr == nil && !cfg.Force {
		if existing, listErr := NewRegistry(filepath.Join(dataDir, "challenges")).List(); listErr == nil && len(existing) > 0 {
			return &SyncResult{
				Updated:  false,
				UpToDate: true,
				Count:    len(existing),
				Dir:      filepath.Join(dataDir, "challenges"),
			}, nil
		}
	}

	expectedSHA, err := fetchExpectedSHA256(ctx, client, baseURL+"/"+challengesChecksumFile)
	if err != nil {
		return nil, err
	}

	destDir := filepath.Join(dataDir, "challenges")
	stateDir := filepath.Join(dataDir, "codinglab")
	statePath := filepath.Join(stateDir, challengesStateFile)

	if !cfg.Force {
		if savedSHA, readErr := os.ReadFile(statePath); readErr == nil && strings.EqualFold(strings.TrimSpace(string(savedSHA)), expectedSHA) {
			if existing, listErr := NewRegistry(destDir).List(); listErr == nil && len(existing) > 0 {
				return &SyncResult{
					Updated:  false,
					UpToDate: true,
					Count:    len(existing),
					SHA256:   expectedSHA,
					Dir:      destDir,
				}, nil
			}
		}
	}

	archiveBytes, err := downloadArchive(ctx, client, baseURL+"/"+challengesArchiveFile)
	if err != nil {
		return nil, err
	}

	sum := sha256.Sum256(archiveBytes)
	actualSHA := hex.EncodeToString(sum[:])
	if subtle.ConstantTimeCompare([]byte(strings.ToLower(actualSHA)), []byte(strings.ToLower(expectedSHA))) != 1 {
		return nil, fmt.Errorf("challenges archive checksum mismatch: expected %s, got %s", expectedSHA, actualSHA)
	}

	if err := os.MkdirAll(dataDir, 0o755); err != nil {
		return nil, fmt.Errorf("create data dir: %w", err)
	}
	stageDir, err := os.MkdirTemp(dataDir, ".challenges-sync-*")
	if err != nil {
		return nil, fmt.Errorf("create staging dir: %w", err)
	}
	_ = os.Chmod(stageDir, 0o755)
	defer func() {
		_ = os.RemoveAll(stageDir)
	}()

	if err := extractChallengesTarGz(archiveBytes, stageDir); err != nil {
		return nil, fmt.Errorf("extract challenges archive: %w", err)
	}

	manifests, err := NewRegistry(stageDir).List()
	if err != nil {
		return nil, fmt.Errorf("validate downloaded challenges: %w", err)
	}
	if len(manifests) == 0 {
		return nil, errors.New("downloaded challenges archive contains no valid challenges")
	}

	managedPath := filepath.Join(stateDir, challengesManagedFile)
	managed := loadManagedChallenges(managedPath)

	added, replaced, skipped, nextManaged, err := mergeChallenges(stageDir, destDir, manifests, managed, cfg.Force)
	if err != nil {
		return nil, fmt.Errorf("install challenges directory: %w", err)
	}

	if err := os.MkdirAll(stateDir, 0o755); err == nil {
		_ = saveManagedChallenges(managedPath, nextManaged)
		_ = writeFileAtomic(statePath, []byte(actualSHA+"\n"), 0o644)
	}

	finalList, err := NewRegistry(destDir).List()
	finalCount := len(manifests)
	if err == nil {
		finalCount = len(finalList)
	}

	updated := added+replaced > 0
	return &SyncResult{
		Updated:  updated,
		UpToDate: !updated,
		Count:    finalCount,
		Added:    added,
		Replaced: replaced,
		Skipped:  skipped,
		SHA256:   actualSHA,
		Dir:      destDir,
	}, nil
}

func challengeKey(m *Manifest) string {
	return m.ID + "@" + m.Version
}

func loadManagedChallenges(path string) map[string]bool {
	out := make(map[string]bool)
	data, err := os.ReadFile(path)
	if err != nil {
		return out
	}
	var keys []string
	if err := json.Unmarshal(data, &keys); err != nil {
		return out
	}
	for _, k := range keys {
		k = strings.TrimSpace(k)
		if k != "" {
			out[k] = true
		}
	}
	return out
}

func saveManagedChallenges(path string, managed map[string]bool) error {
	keys := make([]string, 0, len(managed))
	for k, ok := range managed {
		if ok {
			keys = append(keys, k)
		}
	}
	sort.Strings(keys)
	data, err := json.MarshalIndent(keys, "", "  ")
	if err != nil {
		return err
	}
	return writeFileAtomic(path, append(data, '\n'), 0o644)
}

func writeFileAtomic(dest string, data []byte, perm os.FileMode) error {
	tmp := dest + ".tmp"
	if err := os.WriteFile(tmp, data, perm); err != nil {
		return err
	}
	return os.Rename(tmp, dest)
}

// mergeChallenges installs new remote challenges and refreshes previously synced
// (managed) challenges inside destDir without deleting or overriding user-added
// challenges.
func mergeChallenges(stageDir, destDir string, remote []*Manifest, managed map[string]bool, force bool) (added, replaced, skipped int, nextManaged map[string]bool, err error) {
	if err := os.MkdirAll(destDir, 0o755); err != nil {
		return 0, 0, 0, nil, err
	}

	existingList, err := NewRegistry(destDir).List()
	if err != nil {
		return 0, 0, 0, nil, fmt.Errorf("list existing challenges: %w", err)
	}
	existingByKey := make(map[string]*Manifest, len(existingList))
	for _, m := range existingList {
		existingByKey[challengeKey(m)] = m
	}

	nextManaged = make(map[string]bool, len(remote))
	for _, rm := range remote {
		key := challengeKey(rm)
		relDir, relErr := filepath.Rel(stageDir, rm.Dir)
		if relErr != nil {
			return added, replaced, skipped, nil, relErr
		}
		destPath := filepath.Join(destDir, relDir)
		cleanDest := filepath.Clean(destPath)

		existing, hasKey := existingByKey[key]
		_, statErr := os.Stat(destPath)
		destExists := statErr == nil
		if statErr != nil && !os.IsNotExist(statErr) {
			return added, replaced, skipped, nil, statErr
		}

		if !hasKey && !destExists {
			if err := os.MkdirAll(filepath.Dir(destPath), 0o755); err != nil {
				return added, replaced, skipped, nil, err
			}
			if err := swapDirAtomic(rm.Dir, destPath); err != nil {
				return added, replaced, skipped, nil, err
			}
			added++
			nextManaged[key] = true
			continue
		}

		// Preserve user-added/unmanaged challenges (and avoid duplicating an id@version
		// that already lives in a different directory).
		if !managed[key] && !force {
			skipped++
			continue
		}
		if hasKey && filepath.Clean(existing.Dir) != cleanDest {
			if !managed[key] {
				skipped++
				continue
			}
			if err := swapDirAtomic(rm.Dir, existing.Dir); err != nil {
				return added, replaced, skipped, nil, err
			}
			replaced++
			nextManaged[key] = true
			continue
		}

		if err := os.MkdirAll(filepath.Dir(destPath), 0o755); err != nil {
			return added, replaced, skipped, nil, err
		}
		if err := swapDirAtomic(rm.Dir, destPath); err != nil {
			return added, replaced, skipped, nil, err
		}
		replaced++
		nextManaged[key] = true
	}

	return added, replaced, skipped, nextManaged, nil
}

func validateSyncBaseURL(raw string) error {
	u, err := url.Parse(raw)
	if err != nil {
		return fmt.Errorf("invalid challenges URL: %w", err)
	}
	if u.Scheme == "https" && u.Host != "" {
		return nil
	}
	if u.Scheme == "http" {
		host := strings.ToLower(strings.TrimSpace(u.Hostname()))
		if host == "localhost" {
			return nil
		}
		if ip := net.ParseIP(host); ip != nil && ip.IsLoopback() {
			return nil
		}
	}
	return fmt.Errorf("challenges URL must use https (got %q)", raw)
}

func fetchExpectedSHA256(ctx context.Context, client *http.Client, checksumURL string) (string, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, checksumURL, nil)
	if err != nil {
		return "", err
	}
	req.Header.Set("Cache-Control", "no-cache")

	resp, err := client.Do(req)
	if err != nil {
		return "", fmt.Errorf("fetch challenges checksum: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return "", fmt.Errorf("fetch challenges checksum: HTTP %d", resp.StatusCode)
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, maxChecksumBytes+1))
	if err != nil {
		return "", fmt.Errorf("read challenges checksum: %w", err)
	}
	if len(body) > maxChecksumBytes {
		return "", errors.New("challenges checksum file exceeds maximum size")
	}

	fields := strings.Fields(string(body))
	if len(fields) == 0 {
		return "", errors.New("empty challenges checksum file")
	}
	sum := strings.ToLower(fields[0])
	if len(sum) != sha256.Size*2 {
		return "", fmt.Errorf("invalid SHA256 checksum length: %d", len(sum))
	}
	if _, err := hex.DecodeString(sum); err != nil {
		return "", fmt.Errorf("invalid SHA256 checksum hex: %w", err)
	}
	return sum, nil
}

func downloadArchive(ctx context.Context, client *http.Client, archiveURL string) ([]byte, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, archiveURL, nil)
	if err != nil {
		return nil, err
	}
	resp, err := client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("download challenges archive: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("download challenges archive: HTTP %d", resp.StatusCode)
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, maxArchiveBytes+1))
	if err != nil {
		return nil, fmt.Errorf("read challenges archive: %w", err)
	}
	if int64(len(data)) > maxArchiveBytes {
		return nil, errors.New("challenges archive exceeds maximum allowed size")
	}
	return data, nil
}

func extractChallengesTarGz(data []byte, destDir string) error {
	gzr, err := gzip.NewReader(bytes.NewReader(data))
	if err != nil {
		return fmt.Errorf("open gzip stream: %w", err)
	}
	defer gzr.Close()

	tr := tar.NewReader(gzr)
	var totalBytes int64
	entries := 0
	cleanRoot := filepath.Clean(destDir) + string(os.PathSeparator)

	for {
		hdr, err := tr.Next()
		if err == io.EOF {
			break
		}
		if err != nil {
			return fmt.Errorf("read tar entry: %w", err)
		}
		entries++
		if entries > maxArchiveEntries {
			return errors.New("archive contains too many entries")
		}

		rel, skip, err := sanitizeArchivePath(hdr.Name)
		if err != nil {
			return err
		}
		if skip {
			continue
		}

		target := filepath.Join(destDir, filepath.FromSlash(rel))
		if !strings.HasPrefix(filepath.Clean(target)+string(os.PathSeparator), cleanRoot) && filepath.Clean(target) != filepath.Clean(destDir) {
			return fmt.Errorf("archive entry escapes destination: %q", hdr.Name)
		}

		switch hdr.Typeflag {
		case tar.TypeDir:
			if err := os.MkdirAll(target, 0o755); err != nil {
				return err
			}
		case tar.TypeReg, tar.TypeRegA:
			if hdr.Size < 0 || hdr.Size > maxExtractedFile {
				return fmt.Errorf("archive file %q exceeds size limit (%d bytes)", rel, hdr.Size)
			}
			if err := os.MkdirAll(filepath.Dir(target), 0o755); err != nil {
				return err
			}
			out, err := os.OpenFile(target, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o644)
			if err != nil {
				return err
			}
			n, copyErr := io.Copy(out, io.LimitReader(tr, maxExtractedFile+1))
			closeErr := out.Close()
			if copyErr != nil {
				return copyErr
			}
			if closeErr != nil {
				return closeErr
			}
			if n > maxExtractedFile {
				return fmt.Errorf("archive file %q exceeded size limit while reading", rel)
			}
			totalBytes += n
			if totalBytes > maxExtractedTotal {
				return errors.New("extracted challenges exceed total size limit")
			}
		default:
			return fmt.Errorf("unsupported tar entry type %q for %q", hdr.Typeflag, hdr.Name)
		}
	}
	return nil
}

func sanitizeArchivePath(name string) (rel string, skip bool, err error) {
	if name == "" || strings.ContainsRune(name, '\x00') || strings.Contains(name, "\\") {
		return "", false, fmt.Errorf("invalid archive path: %q", name)
	}
	if strings.HasPrefix(name, "/") {
		return "", false, fmt.Errorf("absolute path not allowed in archive: %q", name)
	}
	cleaned := path.Clean(strings.TrimPrefix(name, "./"))
	if cleaned == "." || cleaned == "" {
		return "", true, nil
	}
	if cleaned == ".." || strings.HasPrefix(cleaned, "../") {
		return "", false, fmt.Errorf("path traversal not allowed in archive: %q", name)
	}
	// Accept either <id>/<version>/... or challenges/<id>/<version>/...
	if cleaned == "challenges" {
		return "", true, nil
	}
	cleaned = strings.TrimPrefix(cleaned, "challenges/")
	parts := strings.Split(cleaned, "/")
	for _, p := range parts {
		if p == "" || p == "." || p == ".." {
			return "", false, fmt.Errorf("invalid path segment in archive: %q", name)
		}
		if strings.HasPrefix(p, ".") {
			return "", true, nil
		}
	}
	return cleaned, false, nil
}

func swapDirAtomic(stageDir, destDir string) error {
	backupDir := destDir + ".bak"
	_ = os.RemoveAll(backupDir)

	hadExisting := false
	if _, err := os.Stat(destDir); err == nil {
		if err := os.Rename(destDir, backupDir); err != nil {
			return err
		}
		hadExisting = true
	}

	if err := os.Rename(stageDir, destDir); err != nil {
		if hadExisting {
			_ = os.Rename(backupDir, destDir)
		}
		return err
	}

	if hadExisting {
		_ = os.RemoveAll(backupDir)
	}
	return nil
}

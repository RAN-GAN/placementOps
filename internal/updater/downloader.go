package updater

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"strings"
	"time"
)

const (
	// DefaultMaxAssetBytes bounds release binary downloads (256 MiB).
	DefaultMaxAssetBytes int64 = 256 << 20
	// DefaultMaxChecksumBytes bounds checksum manifest downloads (1 MiB).
	DefaultMaxChecksumBytes int64 = 1 << 20
)

// ProgressFunc receives download progress updates. total is -1 when unknown.
type ProgressFunc func(downloaded, total int64)

// DownloadConfig configures asset and checksum downloads.
type DownloadConfig struct {
	HTTPClient        *http.Client
	MaxAssetBytes     int64
	AllowInsecureHTTP bool
	Progress          ProgressFunc
}

// Downloader streams release assets and checksum files over HTTP(S).
type Downloader struct {
	httpClient        *http.Client
	maxAssetBytes     int64
	allowInsecureHTTP bool
	progress          ProgressFunc
}

// NewDownloader creates a Downloader with safe defaults.
func NewDownloader(cfg DownloadConfig) *Downloader {
	client := cfg.HTTPClient
	if client == nil {
		client = &http.Client{Timeout: 5 * time.Minute}
	}
	maxBytes := cfg.MaxAssetBytes
	if maxBytes <= 0 {
		maxBytes = DefaultMaxAssetBytes
	}
	return &Downloader{
		httpClient:        client,
		maxAssetBytes:     maxBytes,
		allowInsecureHTTP: cfg.AllowInsecureHTTP,
		progress:          cfg.Progress,
	}
}

// DownloadAsset downloads rawURL to a temporary file inside destDir (or os.TempDir() if empty).
// The caller owns the returned file path and should remove it when finished.
func (d *Downloader) DownloadAsset(ctx context.Context, rawURL string, destDir string, expectedSize int64) (string, error) {
	if ctx == nil {
		ctx = context.Background()
	}
	if err := d.validateURL(rawURL); err != nil {
		return "", err
	}
	if expectedSize > d.maxAssetBytes {
		return "", fmt.Errorf("release asset size (%d bytes) exceeds max limit (%d bytes)", expectedSize, d.maxAssetBytes)
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, rawURL, nil)
	if err != nil {
		return "", fmt.Errorf("creating download request: %w", err)
	}
	req.Header.Set("User-Agent", "placement-updater/"+Version)

	resp, err := d.httpClient.Do(req)
	if err != nil {
		return "", fmt.Errorf("downloading release asset: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return "", fmt.Errorf("download failed with HTTP %d", resp.StatusCode)
	}
	if resp.ContentLength > d.maxAssetBytes {
		return "", fmt.Errorf("content length (%d bytes) exceeds max limit (%d bytes)", resp.ContentLength, d.maxAssetBytes)
	}

	tmpFile, err := os.CreateTemp(destDir, "placement-update-*.tmp")
	if err != nil {
		return "", fmt.Errorf("creating staging file: %w", err)
	}
	tmpPath := tmpFile.Name()
	cleanup := true
	defer func() {
		if cleanup {
			_ = tmpFile.Close()
			_ = os.Remove(tmpPath)
		}
	}()

	total := resp.ContentLength
	if total <= 0 && expectedSize > 0 {
		total = expectedSize
	}

	var reader io.Reader = io.LimitReader(resp.Body, d.maxAssetBytes+1)
	if d.progress != nil {
		reader = &progressReader{
			r:        reader,
			total:    total,
			callback: d.progress,
		}
	}

	written, err := io.Copy(tmpFile, reader)
	if err != nil {
		return "", fmt.Errorf("writing downloaded asset: %w", err)
	}
	if written > d.maxAssetBytes {
		return "", fmt.Errorf("downloaded asset exceeded max limit (%d bytes)", d.maxAssetBytes)
	}
	if written == 0 {
		return "", fmt.Errorf("downloaded asset is empty")
	}
	if expectedSize > 0 && written != expectedSize {
		return "", fmt.Errorf("downloaded size mismatch: got %d bytes, expected %d bytes", written, expectedSize)
	}
	if err := tmpFile.Sync(); err != nil {
		return "", fmt.Errorf("syncing downloaded asset: %w", err)
	}
	if err := tmpFile.Close(); err != nil {
		return "", fmt.Errorf("closing downloaded asset: %w", err)
	}

	cleanup = false
	return tmpPath, nil
}

// DownloadBytes fetches a small file (such as a SHA256 checksum manifest) into memory.
func (d *Downloader) DownloadBytes(ctx context.Context, rawURL string, maxBytes int64) ([]byte, error) {
	if ctx == nil {
		ctx = context.Background()
	}
	if err := d.validateURL(rawURL); err != nil {
		return nil, err
	}
	if maxBytes <= 0 {
		maxBytes = DefaultMaxChecksumBytes
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, rawURL, nil)
	if err != nil {
		return nil, fmt.Errorf("creating request: %w", err)
	}
	req.Header.Set("User-Agent", "placement-updater/"+Version)

	resp, err := d.httpClient.Do(req)
	if err != nil {
		return nil, fmt.Errorf("downloading %s: %w", rawURL, err)
	}
	defer resp.Body.Close()

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, fmt.Errorf("download failed with HTTP %d", resp.StatusCode)
	}

	data, err := io.ReadAll(io.LimitReader(resp.Body, maxBytes+1))
	if err != nil {
		return nil, fmt.Errorf("reading response: %w", err)
	}
	if int64(len(data)) > maxBytes {
		return nil, fmt.Errorf("response exceeded max size (%d bytes)", maxBytes)
	}
	return data, nil
}

func (d *Downloader) validateURL(rawURL string) error {
	parsed, err := url.Parse(strings.TrimSpace(rawURL))
	if err != nil || parsed.Scheme == "" || parsed.Host == "" {
		return fmt.Errorf("invalid download URL %q", rawURL)
	}
	scheme := strings.ToLower(parsed.Scheme)
	if scheme == "https" {
		return nil
	}
	if scheme == "http" && (d.allowInsecureHTTP || isLoopbackHost(parsed.Hostname())) {
		return nil
	}
	return fmt.Errorf("refusing insecure download scheme %q", parsed.Scheme)
}

func isLoopbackHost(host string) bool {
	h := strings.ToLower(strings.TrimSpace(host))
	return h == "127.0.0.1" || h == "localhost" || h == "::1"
}

type progressReader struct {
	r          io.Reader
	downloaded int64
	total      int64
	callback   ProgressFunc
}

func (p *progressReader) Read(b []byte) (int, error) {
	n, err := p.r.Read(b)
	if n > 0 {
		p.downloaded += int64(n)
		p.callback(p.downloaded, p.total)
	}
	return n, err
}

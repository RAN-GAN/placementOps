package updater

import (
	"archive/tar"
	"archive/zip"
	"compress/gzip"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"runtime"
	"strings"
)

// ErrNotWritable indicates the executable directory cannot be modified by the current user.
var ErrNotWritable = errors.New("executable location is not writable")

// InstallOptions controls how a verified downloaded asset replaces the running executable.
type InstallOptions struct {
	DownloadedPath string
	AssetName      string
	TargetPath     string
	BinaryName     string
}

// InstallResult reports the outcome of replacing the executable.
type InstallResult struct {
	TargetPath string
	BackupPath string
}

// ResolveExecutable returns the symlink-resolved path of the current running binary.
func ResolveExecutable() (string, error) {
	exe, err := os.Executable()
	if err != nil {
		return "", fmt.Errorf("resolving executable path: %w", err)
	}
	resolved, err := filepath.EvalSymlinks(exe)
	if err != nil {
		return exe, nil
	}
	return resolved, nil
}

// CanReplaceExecutable verifies that targetPath exists as a regular file and its
// parent directory is writable by the current process.
func CanReplaceExecutable(targetPath string) error {
	if strings.TrimSpace(targetPath) == "" {
		var err error
		targetPath, err = ResolveExecutable()
		if err != nil {
			return err
		}
	}
	info, err := os.Stat(targetPath)
	if err != nil {
		return fmt.Errorf("checking target binary %s: %w", targetPath, err)
	}
	if info.IsDir() {
		return fmt.Errorf("target path %s is a directory", targetPath)
	}

	dir := filepath.Dir(targetPath)
	probe, err := os.CreateTemp(dir, ".placement-write-check-*")
	if err != nil {
		return fmt.Errorf("%w: %v", ErrNotWritable, err)
	}
	probeName := probe.Name()
	_ = probe.Close()
	_ = os.Remove(probeName)
	return nil
}

// Install extracts (if archived) and atomically replaces the executable binary.
// It only modifies the target binary in its own directory and never touches user data directories.
func Install(opts InstallOptions) (*InstallResult, error) {
	if strings.TrimSpace(opts.DownloadedPath) == "" {
		return nil, fmt.Errorf("downloaded path is required")
	}

	targetPath := strings.TrimSpace(opts.TargetPath)
	if targetPath == "" {
		var err error
		targetPath, err = ResolveExecutable()
		if err != nil {
			return nil, err
		}
	}

	if err := CanReplaceExecutable(targetPath); err != nil {
		return nil, err
	}

	targetInfo, err := os.Stat(targetPath)
	if err != nil {
		return nil, fmt.Errorf("stat target binary: %w", err)
	}
	targetMode := targetInfo.Mode().Perm()
	if targetMode == 0 {
		targetMode = 0755
	}
	targetMode |= 0700

	binaryName := strings.TrimSpace(opts.BinaryName)
	if binaryName == "" {
		binaryName = "placementOps"
		if runtime.GOOS == "windows" {
			binaryName = "placementOps.exe"
		}
	}

	assetHint := strings.ToLower(strings.TrimSpace(opts.AssetName))
	if assetHint == "" {
		assetHint = strings.ToLower(filepath.Base(opts.DownloadedPath))
	}

	// Stage inside the target binary's directory so os.Rename stays on the same filesystem.
	targetDir := filepath.Dir(targetPath)
	stagedFile, err := os.CreateTemp(targetDir, ".placement-staged-*")
	if err != nil {
		return nil, fmt.Errorf("creating staged binary in %s: %w", targetDir, err)
	}
	stagedPath := stagedFile.Name()
	keepStaged := false
	defer func() {
		if !keepStaged {
			_ = stagedFile.Close()
			_ = os.Remove(stagedPath)
		}
	}()

	switch {
	case strings.HasSuffix(assetHint, ".tar.gz") || strings.HasSuffix(assetHint, ".tgz"):
		err = extractTarGzBinary(opts.DownloadedPath, binaryName, stagedFile)
	case strings.HasSuffix(assetHint, ".zip"):
		err = extractZipBinary(opts.DownloadedPath, binaryName, stagedFile)
	default:
		err = copyRawBinary(opts.DownloadedPath, stagedFile)
	}
	if err != nil {
		return nil, err
	}

	if err := stagedFile.Chmod(targetMode); err != nil {
		return nil, fmt.Errorf("setting executable permissions: %w", err)
	}
	if err := stagedFile.Sync(); err != nil {
		return nil, fmt.Errorf("syncing staged binary: %w", err)
	}
	if err := stagedFile.Close(); err != nil {
		return nil, fmt.Errorf("closing staged binary: %w", err)
	}

	backupPath := targetPath + ".old"
	if runtime.GOOS == "windows" {
		_ = os.Remove(backupPath)
		if err := os.Rename(targetPath, backupPath); err != nil {
			return nil, fmt.Errorf("moving running executable aside: %w", err)
		}
		if err := os.Rename(stagedPath, targetPath); err != nil {
			_ = os.Rename(backupPath, targetPath)
			return nil, fmt.Errorf("installing new executable: %w", err)
		}
		keepStaged = true
		_ = os.Remove(backupPath) // Fails while running on Windows; cleaned up on next startup.
		return &InstallResult{TargetPath: targetPath, BackupPath: backupPath}, nil
	}

	if err := os.Rename(stagedPath, targetPath); err != nil {
		return nil, fmt.Errorf("replacing executable %s: %w", targetPath, err)
	}
	keepStaged = true
	return &InstallResult{TargetPath: targetPath}, nil
}

// CleanupOldBinary removes leftover ".old" backup binaries from prior Windows updates.
func CleanupOldBinary(targetPath string) {
	if strings.TrimSpace(targetPath) == "" {
		resolved, err := ResolveExecutable()
		if err != nil {
			return
		}
		targetPath = resolved
	}
	oldPath := targetPath + ".old"
	if _, err := os.Stat(oldPath); err == nil {
		_ = os.Remove(oldPath)
	}
}

func copyRawBinary(srcPath string, dst *os.File) error {
	src, err := os.Open(srcPath)
	if err != nil {
		return fmt.Errorf("opening downloaded binary: %w", err)
	}
	defer src.Close()

	written, err := io.Copy(dst, io.LimitReader(src, DefaultMaxAssetBytes+1))
	if err != nil {
		return fmt.Errorf("copying binary: %w", err)
	}
	if written == 0 {
		return fmt.Errorf("downloaded binary is empty")
	}
	if written > DefaultMaxAssetBytes {
		return fmt.Errorf("binary exceeds maximum allowed size")
	}
	return nil
}

func extractTarGzBinary(archivePath, binaryName string, dst *os.File) error {
	f, err := os.Open(archivePath)
	if err != nil {
		return fmt.Errorf("opening tar.gz archive: %w", err)
	}
	defer f.Close()

	gzr, err := gzip.NewReader(f)
	if err != nil {
		return fmt.Errorf("reading gzip stream: %w", err)
	}
	defer gzr.Close()

	tr := tar.NewReader(gzr)
	for {
		hdr, err := tr.Next()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			return fmt.Errorf("reading tar entry: %w", err)
		}
		if hdr.Typeflag != tar.TypeReg {
			continue
		}
		if !isSafeArchivePath(hdr.Name) {
			continue
		}
		if matchesBinaryEntry(hdr.Name, binaryName) {
			written, err := io.Copy(dst, io.LimitReader(tr, DefaultMaxAssetBytes+1))
			if err != nil {
				return fmt.Errorf("extracting binary from tar.gz: %w", err)
			}
			if written == 0 {
				return fmt.Errorf("extracted binary %s is empty", hdr.Name)
			}
			if written > DefaultMaxAssetBytes {
				return fmt.Errorf("extracted binary exceeds max size")
			}
			return nil
		}
	}
	return fmt.Errorf("binary %q not found in archive %s", binaryName, filepath.Base(archivePath))
}

func extractZipBinary(archivePath, binaryName string, dst *os.File) error {
	zr, err := zip.OpenReader(archivePath)
	if err != nil {
		return fmt.Errorf("opening zip archive: %w", err)
	}
	defer zr.Close()

	for _, f := range zr.File {
		if f.FileInfo().IsDir() {
			continue
		}
		if !isSafeArchivePath(f.Name) {
			continue
		}
		if matchesBinaryEntry(f.Name, binaryName) {
			rc, err := f.Open()
			if err != nil {
				return fmt.Errorf("opening zip entry %s: %w", f.Name, err)
			}
			written, copyErr := io.Copy(dst, io.LimitReader(rc, DefaultMaxAssetBytes+1))
			_ = rc.Close()
			if copyErr != nil {
				return fmt.Errorf("extracting binary from zip: %w", copyErr)
			}
			if written == 0 {
				return fmt.Errorf("extracted binary %s is empty", f.Name)
			}
			if written > DefaultMaxAssetBytes {
				return fmt.Errorf("extracted binary exceeds max size")
			}
			return nil
		}
	}
	return fmt.Errorf("binary %q not found in zip %s", binaryName, filepath.Base(archivePath))
}

func isSafeArchivePath(name string) bool {
	cleaned := filepath.Clean(filepath.FromSlash(name))
	if filepath.IsAbs(cleaned) || strings.HasPrefix(cleaned, "..") {
		return false
	}
	return true
}

func matchesBinaryEntry(entryName, wantName string) bool {
	base := strings.ToLower(filepath.Base(filepath.FromSlash(entryName)))
	want := strings.ToLower(wantName)
	candidates := []string{want}
	if want == "placementops" {
		candidates = append(candidates, "placement")
	} else if want == "placementops.exe" {
		candidates = append(candidates, "placement.exe")
	}
	for _, cand := range candidates {
		if base == cand {
			return true
		}
		candNoExt := strings.TrimSuffix(cand, ".exe")
		if strings.HasPrefix(base, candNoExt+"-") &&
			(strings.HasSuffix(base, ".exe") == strings.HasSuffix(cand, ".exe")) {
			return true
		}
	}
	return false
}

package updater

import (
	"archive/tar"
	"archive/zip"
	"compress/gzip"
	"os"
	"path/filepath"
	"testing"
)

func TestInstallRawAndPreservesUserData(t *testing.T) {
	workDir := t.TempDir()
	targetBin := filepath.Join(workDir, "placement")
	if err := os.WriteFile(targetBin, []byte("old-binary-v1"), 0755); err != nil {
		t.Fatalf("WriteFile target: %v", err)
	}

	// Create user data files in the same root directory to prove Install never touches them.
	userFiles := map[string]string{
		filepath.Join(workDir, "placements.db"):            "sqlite-user-db-bytes",
		filepath.Join(workDir, "profile.json"):             `{"name":"Student"}`,
		filepath.Join(workDir, "data", "applications.md"):  "# Canonical Tracker",
		filepath.Join(workDir, "data", "status-log.tsv"):   "id\tplacement_id\n",
		filepath.Join(workDir, "reports", "001-acme.md"):   "# Report 001",
		filepath.Join(workDir, "resumes", "resume.typ"):    "= Resume",
		filepath.Join(workDir, "placement-data", "keep"):   "user-volume-data",
	}
	for path, content := range userFiles {
		if err := os.MkdirAll(filepath.Dir(path), 0755); err != nil {
			t.Fatalf("MkdirAll: %v", err)
		}
		if err := os.WriteFile(path, []byte(content), 0644); err != nil {
			t.Fatalf("WriteFile user data: %v", err)
		}
	}

	dlDir := t.TempDir()
	downloaded := filepath.Join(dlDir, "placement-linux-amd64")
	if err := os.WriteFile(downloaded, []byte("new-binary-v2"), 0600); err != nil {
		t.Fatalf("WriteFile download: %v", err)
	}

	res, err := Install(InstallOptions{
		DownloadedPath: downloaded,
		AssetName:      "placement-linux-amd64",
		TargetPath:     targetBin,
	})
	if err != nil {
		t.Fatalf("Install failed: %v", err)
	}
	if res.TargetPath != targetBin {
		t.Fatalf("unexpected target path: %s", res.TargetPath)
	}

	gotBin, err := os.ReadFile(targetBin)
	if err != nil {
		t.Fatalf("ReadFile target: %v", err)
	}
	if string(gotBin) != "new-binary-v2" {
		t.Fatalf("expected replaced binary, got %q", gotBin)
	}
	info, err := os.Stat(targetBin)
	if err != nil {
		t.Fatalf("Stat target: %v", err)
	}
	if info.Mode().Perm()&0100 == 0 {
		t.Fatalf("expected executable bit set on %s (mode=%v)", targetBin, info.Mode())
	}

	// Assert every single user file is completely untouched.
	for path, want := range userFiles {
		got, err := os.ReadFile(path)
		if err != nil {
			t.Fatalf("user file %s missing after update: %v", path, err)
		}
		if string(got) != want {
			t.Fatalf("user file %s modified: got %q, want %q", path, got, want)
		}
	}
}

func TestInstallTarGzAndZip(t *testing.T) {
	t.Run("tar.gz", func(t *testing.T) {
		dir := t.TempDir()
		target := filepath.Join(dir, "placement")
		if err := os.WriteFile(target, []byte("old"), 0755); err != nil {
			t.Fatalf("WriteFile: %v", err)
		}

		archivePath := filepath.Join(t.TempDir(), "placement_v2_linux_amd64.tar.gz")
		f, err := os.Create(archivePath)
		if err != nil {
			t.Fatalf("Create: %v", err)
		}
		gw := gzip.NewWriter(f)
		tw := tar.NewWriter(gw)
		// Traversal entry must be ignored
		_ = tw.WriteHeader(&tar.Header{Name: "../evil", Mode: 0755, Size: 3, Typeflag: tar.TypeReg})
		_, _ = tw.Write([]byte("bad"))
		// Valid binary entry
		binBytes := []byte("new-from-tar-gz")
		_ = tw.WriteHeader(&tar.Header{Name: "bin/placement", Mode: 0755, Size: int64(len(binBytes)), Typeflag: tar.TypeReg})
		_, _ = tw.Write(binBytes)
		_ = tw.Close()
		_ = gw.Close()
		_ = f.Close()

		if _, err := Install(InstallOptions{
			DownloadedPath: archivePath,
			AssetName:      "placement_v2_linux_amd64.tar.gz",
			TargetPath:     target,
			BinaryName:     "placement",
		}); err != nil {
			t.Fatalf("Install tar.gz failed: %v", err)
		}

		got, _ := os.ReadFile(target)
		if string(got) != "new-from-tar-gz" {
			t.Fatalf("unexpected extracted binary: %q", got)
		}
	})

	t.Run("zip", func(t *testing.T) {
		dir := t.TempDir()
		target := filepath.Join(dir, "placement.exe")
		if err := os.WriteFile(target, []byte("old"), 0755); err != nil {
			t.Fatalf("WriteFile: %v", err)
		}

		archivePath := filepath.Join(t.TempDir(), "placement_v2_windows_amd64.zip")
		f, err := os.Create(archivePath)
		if err != nil {
			t.Fatalf("Create: %v", err)
		}
		zw := zip.NewWriter(f)
		w, _ := zw.Create("placement.exe")
		_, _ = w.Write([]byte("new-from-zip"))
		_ = zw.Close()
		_ = f.Close()

		if _, err := Install(InstallOptions{
			DownloadedPath: archivePath,
			AssetName:      "placement_v2_windows_amd64.zip",
			TargetPath:     target,
			BinaryName:     "placement.exe",
		}); err != nil {
			t.Fatalf("Install zip failed: %v", err)
		}

		got, _ := os.ReadFile(target)
		if string(got) != "new-from-zip" {
			t.Fatalf("unexpected extracted binary: %q", got)
		}
	})
}

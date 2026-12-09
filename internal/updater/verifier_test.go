package updater

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"os"
	"path/filepath"
	"testing"
)

func TestVerifyFileSHA256(t *testing.T) {
	dir := t.TempDir()
	filePath := filepath.Join(dir, "asset.bin")
	content := []byte("placement-release-binary-content")
	if err := os.WriteFile(filePath, content, 0600); err != nil {
		t.Fatalf("WriteFile: %v", err)
	}

	sum := sha256.Sum256(content)
	goodHex := hex.EncodeToString(sum[:])

	if err := VerifyFileSHA256(filePath, goodHex); err != nil {
		t.Fatalf("VerifyFileSHA256 failed on valid hash: %v", err)
	}

	badHex := "0000000000000000000000000000000000000000000000000000000000000000"
	if err := VerifyFileSHA256(filePath, badHex); !errors.Is(err, ErrChecksumMismatch) {
		t.Fatalf("expected ErrChecksumMismatch, got %v", err)
	}
}

func TestParseChecksum(t *testing.T) {
	validHash := "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
	otherHash := "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"

	// Single bare hash
	got, err := ParseChecksum(validHash+"\n", "placement-linux-amd64")
	if err != nil || got != validHash {
		t.Fatalf("single hash parse failed: got=%q err=%v", got, err)
	}

	// Multi-line sha256sum manifest with * and ./ prefixes
	manifest := "# generated checksums\n" +
		otherHash + "  placement-darwin-arm64\n" +
		validHash + " *./dist/placement-linux-amd64\n"
	got, err = ParseChecksum(manifest, "placement-linux-amd64")
	if err != nil || got != validHash {
		t.Fatalf("manifest parse failed: got=%q err=%v", got, err)
	}

	// BSD format
	bsd := "SHA256 (placement-windows-amd64.exe) = " + validHash + "\n"
	got, err = ParseChecksum(bsd, "placement-windows-amd64.exe")
	if err != nil || got != validHash {
		t.Fatalf("BSD checksum parse failed: got=%q err=%v", got, err)
	}

	// Missing asset
	if _, err := ParseChecksum(manifest, "placement-windows-amd64.exe"); !errors.Is(err, ErrChecksumNotFound) {
		t.Fatalf("expected ErrChecksumNotFound, got %v", err)
	}

	// Invalid digest
	if _, err := ParseChecksum("not-a-hash", "placement-linux-amd64"); !errors.Is(err, ErrInvalidChecksum) {
		t.Fatalf("expected ErrInvalidChecksum, got %v", err)
	}
}

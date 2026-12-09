package updater

import (
	"bufio"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
)

var (
	// ErrChecksumMismatch indicates the downloaded file's SHA256 digest does not match.
	ErrChecksumMismatch = errors.New("sha256 checksum mismatch")
	// ErrChecksumNotFound indicates no matching checksum entry was found for the asset.
	ErrChecksumNotFound = errors.New("checksum entry not found for asset")
	// ErrInvalidChecksum indicates a malformed SHA256 digest string.
	ErrInvalidChecksum = errors.New("invalid sha256 checksum format")
)

// ComputeSHA256 calculates the lowercase hex-encoded SHA256 digest of filePath.
func ComputeSHA256(filePath string) (string, error) {
	f, err := os.Open(filePath)
	if err != nil {
		return "", fmt.Errorf("opening file for sha256: %w", err)
	}
	defer f.Close()

	h := sha256.New()
	if _, err := io.Copy(h, f); err != nil {
		return "", fmt.Errorf("hashing file: %w", err)
	}
	return hex.EncodeToString(h.Sum(nil)), nil
}

// VerifyFileSHA256 verifies that filePath matches expectedHex (64-char hex SHA256).
func VerifyFileSHA256(filePath string, expectedHex string) error {
	normalized, err := normalizeSHA256Hex(expectedHex)
	if err != nil {
		return err
	}

	actual, err := ComputeSHA256(filePath)
	if err != nil {
		return err
	}

	if subtle.ConstantTimeCompare([]byte(actual), []byte(normalized)) != 1 {
		return fmt.Errorf("%w: expected %s, got %s", ErrChecksumMismatch, normalized, actual)
	}
	return nil
}

// ParseChecksum extracts the SHA256 hex digest for assetName from either a single-hash
// `.sha256` file or a multi-line `checksums.txt` / `SHA256SUMS` manifest.
func ParseChecksum(content string, assetName string) (string, error) {
	target := strings.TrimSpace(assetName)
	targetBase := filepath.Base(target)

	var nonEmptyLines []string
	scanner := bufio.NewScanner(strings.NewReader(content))
	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		nonEmptyLines = append(nonEmptyLines, line)
	}
	if err := scanner.Err(); err != nil {
		return "", fmt.Errorf("reading checksum content: %w", err)
	}
	if len(nonEmptyLines) == 0 {
		return "", fmt.Errorf("%w: empty checksum file", ErrChecksumNotFound)
	}

	// Single bare hash (e.g. `<asset>.sha256` containing only the digest).
	if len(nonEmptyLines) == 1 && !strings.ContainsAny(nonEmptyLines[0], " \t") {
		return normalizeSHA256Hex(nonEmptyLines[0])
	}

	for _, line := range nonEmptyLines {
		fields := strings.Fields(line)
		if len(fields) < 2 {
			continue
		}
		digest, err := normalizeSHA256Hex(fields[0])
		if err != nil {
			continue
		}
		// Standard sha256sum binary-mode prefix `*filename` or `./path/filename`.
		entryName := strings.TrimPrefix(fields[1], "*")
		entryName = strings.TrimPrefix(entryName, "./")
		entryBase := filepath.Base(filepath.FromSlash(entryName))

		if strings.EqualFold(entryName, target) || strings.EqualFold(entryBase, targetBase) {
			return digest, nil
		}
	}

	// Handle BSD-style: `SHA256 (filename) = <hex>`
	for _, line := range nonEmptyLines {
		if strings.HasPrefix(strings.ToUpper(line), "SHA256 (") {
			if closeIdx := strings.Index(line, ") = "); closeIdx > len("SHA256 (") {
				entryName := line[len("SHA256 ("):closeIdx]
				hexPart := strings.TrimSpace(line[closeIdx+4:])
				if strings.EqualFold(filepath.Base(entryName), targetBase) {
					return normalizeSHA256Hex(hexPart)
				}
			}
		}
	}

	return "", fmt.Errorf("%w: %s", ErrChecksumNotFound, targetBase)
}

func normalizeSHA256Hex(raw string) (string, error) {
	cleaned := strings.ToLower(strings.TrimSpace(raw))
	if len(cleaned) != 64 {
		return "", fmt.Errorf("%w: expected 64 hex chars, got %d", ErrInvalidChecksum, len(cleaned))
	}
	if _, err := hex.DecodeString(cleaned); err != nil {
		return "", fmt.Errorf("%w: %v", ErrInvalidChecksum, err)
	}
	return cleaned, nil
}

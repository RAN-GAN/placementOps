package codinglab

import (
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
)

// Registry scans local directories for challenges/<id>/<version>/challenge.yaml.
type Registry struct {
	roots []string
}

// DefaultChallengeDirs resolves candidate challenge directories in priority order:
// CODINGLAB_CHALLENGES_DIR env var, <dataDir>/challenges, and ./challenges.
func DefaultChallengeDirs(dataDir string) []string {
	var dirs []string
	if env := strings.TrimSpace(os.Getenv("CODINGLAB_CHALLENGES_DIR")); env != "" {
		dirs = append(dirs, env)
	}
	if dataDir != "" {
		dirs = append(dirs, filepath.Join(dataDir, "challenges"))
	}
	dirs = append(dirs, filepath.Join(".", "challenges"))
	if exe, err := os.Executable(); err == nil && exe != "" {
		dirs = append(dirs, filepath.Join(filepath.Dir(exe), "challenges"))
	}
	return dedupeStrings(dirs)
}

// NewRegistry creates a registry scanning the provided root directories.
func NewRegistry(roots ...string) *Registry {
	return &Registry{roots: dedupeStrings(roots)}
}

// List loads all valid challenges discovered across configured roots.
// Duplicate (id, version) entries in the same root return an error.
func (r *Registry) List() ([]*Manifest, error) {
	seen := make(map[string]string)
	var out []*Manifest

	for _, root := range r.roots {
		entries, err := os.ReadDir(root)
		if err != nil {
			if os.IsNotExist(err) {
				continue
			}
			return nil, fmt.Errorf("read challenges root %s: %w", root, err)
		}
		for _, idEntry := range entries {
			if !idEntry.IsDir() || strings.HasPrefix(idEntry.Name(), ".") {
				continue
			}
			idDir := filepath.Join(root, idEntry.Name())
			verEntries, err := os.ReadDir(idDir)
			if err != nil {
				continue
			}
			for _, verEntry := range verEntries {
				if !verEntry.IsDir() || strings.HasPrefix(verEntry.Name(), ".") {
					continue
				}
				manifestPath := filepath.Join(idDir, verEntry.Name(), "challenge.yaml")
				if _, err := os.Stat(manifestPath); err != nil {
					continue
				}
				m, err := LoadManifest(manifestPath)
				if err != nil {
					return nil, err
				}
				key := m.ID + "@" + m.Version
				if prevRoot, exists := seen[key]; exists {
					if prevRoot == root {
						return nil, fmt.Errorf("duplicate challenge %s in %s", key, root)
					}
					// Higher-priority root already supplied this challenge version.
					continue
				}
				seen[key] = root
				out = append(out, m)
			}
		}
	}

	sort.Slice(out, func(i, j int) bool {
		if out[i].ID != out[j].ID {
			return out[i].ID < out[j].ID
		}
		return out[i].Version > out[j].Version
	})
	return out, nil
}

// Get retrieves a specific challenge by id and version (or the latest lexical version if version is empty).
func (r *Registry) Get(id, version string) (*Manifest, error) {
	list, err := r.List()
	if err != nil {
		return nil, err
	}
	for _, m := range list {
		if m.ID == id && (version == "" || m.Version == version) {
			return m, nil
		}
	}
	if version == "" {
		return nil, fmt.Errorf("challenge %q not found", id)
	}
	return nil, fmt.Errorf("challenge %q version %q not found", id, version)
}

func dedupeStrings(in []string) []string {
	seen := make(map[string]bool, len(in))
	var out []string
	for _, s := range in {
		t := strings.TrimSpace(s)
		if t == "" {
			continue
		}
		clean := filepath.Clean(t)
		if seen[clean] {
			continue
		}
		seen[clean] = true
		out = append(out, clean)
	}
	return out
}

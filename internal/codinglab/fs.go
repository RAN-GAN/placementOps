package codinglab

import (
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"sort"
	"strings"
)

var (
	// ErrPathForbidden is returned when a requested path escapes the workspace or matches a hidden/ignored rule.
	ErrPathForbidden = errors.New("path is forbidden")
)

const maxEditableFileBytes = 2 << 20 // 2 MiB

// FileNode represents a file or directory entry returned to the browser IDE explorer.
type FileNode struct {
	Name     string      `json:"name"`
	Path     string      `json:"path"`
	IsDir    bool        `json:"is_dir"`
	Size     int64       `json:"size,omitempty"`
	Children []*FileNode `json:"children,omitempty"`
}

// WorkspaceFS provides jail-checked, filter-enforced file operations inside a session repository.
type WorkspaceFS struct {
	root        string
	hideGlobs   []string
	ignorePaths []string
}

// NewWorkspaceFS initializes a WorkspaceFS rooted at rootDir.
func NewWorkspaceFS(rootDir string, hideGlobs, ignorePaths []string) (*WorkspaceFS, error) {
	abs, err := filepath.Abs(rootDir)
	if err != nil {
		return nil, err
	}
	realRoot, err := filepath.EvalSymlinks(abs)
	if err != nil {
		if os.IsNotExist(err) {
			realRoot = abs
		} else {
			return nil, err
		}
	}
	normHide := make([]string, 0, len(hideGlobs))
	for _, g := range hideGlobs {
		if t := strings.TrimSpace(filepath.ToSlash(g)); t != "" {
			normHide = append(normHide, strings.TrimPrefix(t, "./"))
		}
	}
	normIgnore := make([]string, 0, len(ignorePaths))
	for _, p := range ignorePaths {
		if t := strings.Trim(strings.TrimSpace(filepath.ToSlash(p)), "/"); t != "" {
			normIgnore = append(normIgnore, t)
		}
	}
	return &WorkspaceFS{
		root:        realRoot,
		hideGlobs:   normHide,
		ignorePaths: normIgnore,
	}, nil
}

// Root returns the canonical absolute root path.
func (w *WorkspaceFS) Root() string {
	return w.root
}

// IsHidden reports whether a relative slash path should be hidden from the explorer and blocked by the API.
func (w *WorkspaceFS) IsHidden(rel string) bool {
	clean := strings.Trim(path.Clean("/"+filepath.ToSlash(strings.TrimSpace(rel))), "/")
	if clean == "" || clean == "." {
		return false
	}
	parts := strings.Split(clean, "/")
	for _, ig := range w.ignorePaths {
		if strings.Contains(ig, "/") {
			if clean == ig || strings.HasPrefix(clean, ig+"/") {
				return true
			}
			continue
		}
		for _, seg := range parts {
			if seg == ig {
				return true
			}
		}
	}
	for _, g := range w.hideGlobs {
		if matchGlob(g, clean) {
			return true
		}
	}
	return false
}

// safePath validates rel, rejects traversal/symlinks escaping root, and rejects hidden paths.
func (w *WorkspaceFS) safePath(rel string) (absPath string, cleanRel string, err error) {
	if err := validateSafeRelPath(rel); err != nil {
		return "", "", fmt.Errorf("%w: %v", ErrPathForbidden, err)
	}
	cleanRel = strings.TrimPrefix(path.Clean(filepath.ToSlash(strings.TrimSpace(rel))), "/")
	if cleanRel == "" || cleanRel == "." || cleanRel == ".." || strings.HasPrefix(cleanRel, "../") {
		return "", "", fmt.Errorf("%w: invalid relative path", ErrPathForbidden)
	}
	if w.IsHidden(cleanRel) {
		return "", "", fmt.Errorf("%w: path is hidden", ErrPathForbidden)
	}

	joined := filepath.Join(w.root, filepath.FromSlash(cleanRel))
	if !isWithinRoot(w.root, joined) {
		return "", "", fmt.Errorf("%w: escapes workspace", ErrPathForbidden)
	}

	// Verify realpath for existing path or nearest existing ancestor to block symlink escapes.
	if realTarget, err := filepath.EvalSymlinks(joined); err == nil {
		if !isWithinRoot(w.root, realTarget) {
			return "", "", fmt.Errorf("%w: symlink escapes workspace", ErrPathForbidden)
		}
		relReal, err := filepath.Rel(w.root, realTarget)
		if err != nil || w.IsHidden(filepath.ToSlash(relReal)) {
			return "", "", fmt.Errorf("%w: symlink target forbidden", ErrPathForbidden)
		}
		return realTarget, cleanRel, nil
	} else if !os.IsNotExist(err) {
		return "", "", err
	}

	// Walk up to find nearest existing parent and ensure it resolves inside root.
	parent := filepath.Dir(joined)
	for parent != w.root && len(parent) > len(w.root) {
		realParent, err := filepath.EvalSymlinks(parent)
		if err == nil {
			if !isWithinRoot(w.root, realParent) {
				return "", "", fmt.Errorf("%w: parent symlink escapes workspace", ErrPathForbidden)
			}
			break
		}
		if !os.IsNotExist(err) {
			return "", "", err
		}
		next := filepath.Dir(parent)
		if next == parent {
			return "", "", fmt.Errorf("%w: escapes workspace", ErrPathForbidden)
		}
		parent = next
	}
	return joined, cleanRel, nil
}

func isWithinRoot(root, target string) bool {
	rel, err := filepath.Rel(root, target)
	if err != nil {
		return false
	}
	if rel == "." {
		return true
	}
	return !strings.HasPrefix(rel, ".."+string(filepath.Separator)) && rel != ".."
}

// Tree returns the filtered hierarchical file tree of the workspace.
func (w *WorkspaceFS) Tree() ([]*FileNode, error) {
	return w.buildDir(w.root, "")
}

func (w *WorkspaceFS) buildDir(absDir, relDir string) ([]*FileNode, error) {
	entries, err := os.ReadDir(absDir)
	if err != nil {
		if os.IsNotExist(err) {
			return []*FileNode{}, nil
		}
		return nil, err
	}
	nodes := make([]*FileNode, 0, len(entries))
	for _, entry := range entries {
		name := entry.Name()
		childRel := name
		if relDir != "" {
			childRel = relDir + "/" + name
		}
		if w.IsHidden(childRel) {
			continue
		}
		// Skip symlinks that escape the workspace root.
		if entry.Type()&fs.ModeSymlink != 0 {
			realTarget, err := filepath.EvalSymlinks(filepath.Join(absDir, name))
			if err != nil || !isWithinRoot(w.root, realTarget) {
				continue
			}
		}
		info, err := entry.Info()
		if err != nil {
			continue
		}
		node := &FileNode{
			Name:  name,
			Path:  childRel,
			IsDir: entry.IsDir(),
		}
		if entry.IsDir() {
			children, err := w.buildDir(filepath.Join(absDir, name), childRel)
			if err != nil {
				return nil, err
			}
			node.Children = children
		} else {
			node.Size = info.Size()
		}
		nodes = append(nodes, node)
	}
	sort.Slice(nodes, func(i, j int) bool {
		if nodes[i].IsDir != nodes[j].IsDir {
			return nodes[i].IsDir
		}
		return strings.ToLower(nodes[i].Name) < strings.ToLower(nodes[j].Name)
	})
	return nodes, nil
}

// Read returns the UTF-8 text contents of a workspace file.
func (w *WorkspaceFS) Read(rel string) (string, error) {
	abs, _, err := w.safePath(rel)
	if err != nil {
		return "", err
	}
	info, err := os.Stat(abs)
	if err != nil {
		return "", err
	}
	if info.IsDir() {
		return "", fmt.Errorf("path %q is a directory", rel)
	}
	if info.Size() > maxEditableFileBytes {
		return "", fmt.Errorf("file %q exceeds %d bytes limit", rel, maxEditableFileBytes)
	}
	data, err := os.ReadFile(abs)
	if err != nil {
		return "", err
	}
	return string(data), nil
}

// Write writes content to rel inside the workspace, creating parent directories as needed.
// For existing files it writes in-place to preserve the file inode so container file
// watchers (e.g. Parcel/chokidar across Docker bind mounts) reliably detect changes.
func (w *WorkspaceFS) Write(rel, content string) error {
	if len(content) > maxEditableFileBytes {
		return fmt.Errorf("content exceeds %d bytes limit", maxEditableFileBytes)
	}
	abs, _, err := w.safePath(rel)
	if err != nil {
		return err
	}
	dir := filepath.Dir(abs)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}
	if info, statErr := os.Stat(abs); statErr == nil && !info.IsDir() {
		f, err := os.OpenFile(abs, os.O_WRONLY|os.O_TRUNC, 0o644)
		if err != nil {
			return err
		}
		if _, err := f.WriteString(content); err != nil {
			_ = f.Close()
			return err
		}
		return f.Close()
	}
	tmp, err := os.CreateTemp(dir, ".placementops-tmp-*")
	if err != nil {
		return err
	}
	tmpPath := tmp.Name()
	if _, err := tmp.WriteString(content); err != nil {
		_ = tmp.Close()
		_ = os.Remove(tmpPath)
		return err
	}
	if err := tmp.Chmod(0o644); err != nil {
		_ = tmp.Close()
		_ = os.Remove(tmpPath)
		return err
	}
	if err := tmp.Close(); err != nil {
		_ = os.Remove(tmpPath)
		return err
	}
	if err := os.Rename(tmpPath, abs); err != nil {
		_ = os.Remove(tmpPath)
		return err
	}
	return nil
}

// Mkdir creates a directory inside the workspace.
func (w *WorkspaceFS) Mkdir(rel string) error {
	abs, _, err := w.safePath(rel)
	if err != nil {
		return err
	}
	return os.MkdirAll(abs, 0o755)
}

// Rename moves a file or directory within the workspace.
func (w *WorkspaceFS) Rename(oldRel, newRel string) error {
	oldAbs, _, err := w.safePath(oldRel)
	if err != nil {
		return err
	}
	newAbs, _, err := w.safePath(newRel)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(newAbs), 0o755); err != nil {
		return err
	}
	return os.Rename(oldAbs, newAbs)
}

// Delete removes a file or directory inside the workspace.
func (w *WorkspaceFS) Delete(rel string) error {
	abs, _, err := w.safePath(rel)
	if err != nil {
		return err
	}
	if abs == w.root {
		return fmt.Errorf("%w: cannot delete workspace root", ErrPathForbidden)
	}
	return os.RemoveAll(abs)
}

// matchGlob supports '*' (single segment), '?' (single char), and '**' (zero or more path segments).
func matchGlob(pattern, target string) bool {
	pSegs := strings.Split(strings.Trim(pattern, "/"), "/")
	tSegs := strings.Split(strings.Trim(target, "/"), "/")
	return matchSegments(pSegs, tSegs)
}

func matchSegments(pSegs, tSegs []string) bool {
	if len(pSegs) == 0 {
		return len(tSegs) == 0
	}
	if pSegs[0] == "**" {
		// '**' matches zero segments or consumes one segment and retries.
		if matchSegments(pSegs[1:], tSegs) {
			return true
		}
		if len(tSegs) > 0 {
			return matchSegments(pSegs, tSegs[1:])
		}
		return false
	}
	if len(tSegs) == 0 {
		return false
	}
	ok, err := path.Match(pSegs[0], tSegs[0])
	if err != nil || !ok {
		return false
	}
	return matchSegments(pSegs[1:], tSegs[1:])
}

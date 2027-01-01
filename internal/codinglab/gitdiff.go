package codinglab

import (
	"bytes"
	"fmt"
	"os/exec"
	"strings"
)

// InitBaseline initializes a git repository in repoDir, commits the initial workspace
// snapshot as "placementops-base", and returns the baseline commit SHA.
func InitBaseline(repoDir string) (string, error) {
	if err := runGit(repoDir, "init"); err != nil {
		return "", fmt.Errorf("git init: %w", err)
	}
	if err := runGit(repoDir, "config", "user.name", "PlacementOps"); err != nil {
		return "", fmt.Errorf("git config user.name: %w", err)
	}
	if err := runGit(repoDir, "config", "user.email", "codinglab@placementops.local"); err != nil {
		return "", fmt.Errorf("git config user.email: %w", err)
	}
	if err := runGit(repoDir, "add", "-A"); err != nil {
		return "", fmt.Errorf("git add: %w", err)
	}
	if err := runGit(repoDir, "commit", "--allow-empty", "-m", "placementops-base"); err != nil {
		return "", fmt.Errorf("git commit baseline: %w", err)
	}
	sha, err := runGitOutput(repoDir, "rev-parse", "HEAD")
	if err != nil {
		return "", fmt.Errorf("git rev-parse HEAD: %w", err)
	}
	return strings.TrimSpace(sha), nil
}

// CollectPatch returns the unified diff against baseSHA (including any candidate commits)
// and a slice of untracked file paths.
func CollectPatch(repoDir, baseSHA string) (patch string, untracked []string, err error) {
	if strings.TrimSpace(baseSHA) == "" {
		return "", nil, fmt.Errorf("missing baseline SHA")
	}
	patch, err = runGitOutput(repoDir, "diff", "--no-color", "--no-ext-diff", "--src-prefix=a/", "--dst-prefix=b/", baseSHA)
	if err != nil {
		return "", nil, fmt.Errorf("git diff %s: %w", baseSHA, err)
	}
	others, err := runGitOutput(repoDir, "ls-files", "--others", "--exclude-standard")
	if err != nil {
		return "", nil, fmt.Errorf("git ls-files: %w", err)
	}
	for _, line := range strings.Split(others, "\n") {
		if trimmed := strings.TrimSpace(line); trimmed != "" {
			untracked = append(untracked, trimmed)
		}
	}
	return patch, untracked, nil
}

// ReadBaselineFile returns the contents of relPath as committed at baseSHA.
func ReadBaselineFile(repoDir, baseSHA, relPath string) (string, error) {
	if strings.TrimSpace(baseSHA) == "" {
		return "", fmt.Errorf("missing baseline SHA")
	}
	spec := strings.TrimSpace(baseSHA) + ":" + strings.TrimPrefix(relPath, "/")
	content, err := runGitOutput(repoDir, "show", spec)
	if err != nil {
		return "", fmt.Errorf("git show %s: %w", spec, err)
	}
	return content, nil
}

func runGit(dir string, args ...string) error {
	_, err := runGitOutput(dir, args...)
	return err
}

func runGitOutput(dir string, args ...string) (string, error) {
	cmd := exec.Command("git", args...)
	cmd.Dir = dir
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	if err := cmd.Run(); err != nil {
		return "", fmt.Errorf("%w: %s", err, strings.TrimSpace(stderr.String()))
	}
	return stdout.String(), nil
}

package prep

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"time"

	"placement-tracker/internal/models"
)

const (
	compileTimeout = 15 * time.Second
	runTimeout     = 5 * time.Second
	maxOutputBytes = 64 * 1024
)

type runtimeSpec struct {
	Language string
	Label    string
	Commands []string
	VerArgs  []string
	AptPkg   string
	DnfPkg   string
	Pacman   string
	BrewPkg  string
	WingetID string
	Note     string
}

var runtimeSpecs = []runtimeSpec{
	{
		Language: "python",
		Label:    "Python 3",
		Commands: []string{"python3", "python"},
		VerArgs:  []string{"--version"},
		AptPkg:   "python3",
		DnfPkg:   "python3",
		Pacman:   "python",
		BrewPkg:  "python",
		WingetID: "Python.Python.3.12",
		Note:     "Runs Python 3 solutions locally.",
	},
	{
		Language: "cpp",
		Label:    "C++ (g++)",
		Commands: []string{"g++"},
		VerArgs:  []string{"--version"},
		AptPkg:   "g++",
		DnfPkg:   "gcc-c++",
		Pacman:   "gcc",
		BrewPkg:  "gcc",
		WingetID: "MSYS2.MSYS2",
		Note:     "Compiles C++17 solutions with g++.",
	},
	{
		Language: "c",
		Label:    "C (gcc)",
		Commands: []string{"gcc"},
		VerArgs:  []string{"--version"},
		AptPkg:   "gcc",
		DnfPkg:   "gcc",
		Pacman:   "gcc",
		BrewPkg:  "gcc",
		WingetID: "MSYS2.MSYS2",
		Note:     "Compiles C solutions with gcc.",
	},
	{
		Language: "java",
		Label:    "Java (JDK)",
		Commands: []string{"javac"},
		VerArgs:  []string{"-version"},
		AptPkg:   "default-jdk",
		DnfPkg:   "java-latest-openjdk-devel",
		Pacman:   "jdk-openjdk",
		BrewPkg:  "openjdk",
		WingetID: "Microsoft.OpenJDK.21",
		Note:     "Compiles and runs Java Main class.",
	},
	{
		Language: "node",
		Label:    "Node.js",
		Commands: []string{"node"},
		VerArgs:  []string{"--version"},
		AptPkg:   "nodejs",
		DnfPkg:   "nodejs",
		Pacman:   "nodejs",
		BrewPkg:  "node",
		WingetID: "OpenJS.NodeJS.LTS",
		Note:     "Runs JavaScript solutions locally.",
	},
}

func firstLine(s string) string {
	s = strings.TrimSpace(s)
	if idx := strings.IndexByte(s, '\n'); idx >= 0 {
		s = s[:idx]
	}
	return strings.TrimSpace(s)
}

func installCommandForSpec(spec runtimeSpec) string {
	switch runtime.GOOS {
	case "darwin":
		return "brew install " + spec.BrewPkg
	case "windows":
		return "winget install -e --id " + spec.WingetID
	default:
		if _, err := exec.LookPath("apt-get"); err == nil {
			return "sudo apt-get update && sudo apt-get install -y " + spec.AptPkg
		}
		if _, err := exec.LookPath("dnf"); err == nil {
			return "sudo dnf install -y " + spec.DnfPkg
		}
		if _, err := exec.LookPath("pacman"); err == nil {
			return "sudo pacman -S --noconfirm " + spec.Pacman
		}
		return "Install " + spec.Label + " via your system package manager"
	}
}

// DetectRuntimes checks availability and versions of local coding runtimes.
func DetectRuntimes(ctx context.Context) []models.PrepRuntime {
	out := make([]models.PrepRuntime, 0, len(runtimeSpecs))
	for _, spec := range runtimeSpecs {
		rt := models.PrepRuntime{
			Language:       spec.Language,
			Label:          spec.Label,
			InstallCommand: installCommandForSpec(spec),
			InstallNote:    spec.Note,
		}
		var foundCmd string
		for _, cmd := range spec.Commands {
			if path, err := exec.LookPath(cmd); err == nil && path != "" {
				// For python, make sure it's actually Python 3
				if spec.Language == "python" && cmd == "python" {
					vCtx, cancel := context.WithTimeout(ctx, 2*time.Second)
					raw, _ := exec.CommandContext(vCtx, path, "--version").CombinedOutput()
					cancel()
					if !strings.Contains(string(raw), "Python 3") {
						continue
					}
				}
				// For java, ensure both javac and java exist
				if spec.Language == "java" {
					if _, jErr := exec.LookPath("java"); jErr != nil {
						continue
					}
				}
				foundCmd = cmd
				break
			}
		}
		if foundCmd != "" {
			rt.Available = true
			rt.Command = foundCmd
			vCtx, cancel := context.WithTimeout(ctx, 2*time.Second)
			raw, _ := exec.CommandContext(vCtx, foundCmd, spec.VerArgs...).CombinedOutput()
			cancel()
			rt.Version = firstLine(string(raw))
		}
		out = append(out, rt)
	}
	return out
}

// RuntimeInstallResult describes the outcome of attempting to install a runtime.
type RuntimeInstallResult struct {
	Installed     bool                 `json:"installed"`
	NeedsTerminal bool                 `json:"needs_terminal"`
	Command       string               `json:"command"`
	Message       string               `json:"message"`
	Output        string               `json:"output,omitempty"`
	Runtimes      []models.PrepRuntime `json:"runtimes"`
}

// InstallRuntime attempts a safe, allowlisted non-interactive runtime install when supported,
// or returns the exact terminal command when elevated privileges are required.
func InstallRuntime(ctx context.Context, language string) (*RuntimeInstallResult, error) {
	var spec *runtimeSpec
	for i := range runtimeSpecs {
		if runtimeSpecs[i].Language == language {
			spec = &runtimeSpecs[i]
			break
		}
	}
	if spec == nil {
		return nil, fmt.Errorf("unsupported runtime: %s", language)
	}

	cmdStr := installCommandForSpec(*spec)
	res := &RuntimeInstallResult{Command: cmdStr}

	instCtx, cancel := context.WithTimeout(ctx, 3*time.Minute)
	defer cancel()

	var cmd *exec.Cmd
	switch runtime.GOOS {
	case "darwin":
		if _, err := exec.LookPath("brew"); err != nil {
			res.NeedsTerminal = true
			res.Message = "Homebrew is not installed. Install Homebrew first, then run the command below."
			res.Runtimes = DetectRuntimes(ctx)
			return res, nil
		}
		cmd = exec.CommandContext(instCtx, "brew", "install", spec.BrewPkg)
	case "windows":
		if _, err := exec.LookPath("winget"); err != nil {
			res.NeedsTerminal = true
			res.Message = "winget is unavailable. Install manually using your package manager."
			res.Runtimes = DetectRuntimes(ctx)
			return res, nil
		}
		cmd = exec.CommandContext(instCtx, "winget", "install", "-e", "--id", spec.WingetID, "--accept-source-agreements", "--accept-package-agreements")
	default:
		// Linux: only run automatically if root or passwordless sudo is available.
		isRoot := os.Geteuid() == 0
		passwordless := isRoot
		if !isRoot {
			chkCtx, chkCancel := context.WithTimeout(ctx, 2*time.Second)
			err := exec.CommandContext(chkCtx, "sudo", "-n", "true").Run()
			chkCancel()
			passwordless = err == nil
		}
		if !passwordless {
			res.NeedsTerminal = true
			res.Message = "Administrator permission is required. Run this command in a terminal, then click Re-check."
			res.Runtimes = DetectRuntimes(ctx)
			return res, nil
		}
		if _, err := exec.LookPath("apt-get"); err == nil {
			if isRoot {
				cmd = exec.CommandContext(instCtx, "sh", "-c", "apt-get update && apt-get install -y "+spec.AptPkg)
			} else {
				cmd = exec.CommandContext(instCtx, "sudo", "-n", "sh", "-c", "apt-get update && apt-get install -y "+spec.AptPkg)
			}
		} else if _, err := exec.LookPath("dnf"); err == nil {
			if isRoot {
				cmd = exec.CommandContext(instCtx, "dnf", "install", "-y", spec.DnfPkg)
			} else {
				cmd = exec.CommandContext(instCtx, "sudo", "-n", "dnf", "install", "-y", spec.DnfPkg)
			}
		} else if _, err := exec.LookPath("pacman"); err == nil {
			if isRoot {
				cmd = exec.CommandContext(instCtx, "pacman", "-S", "--noconfirm", spec.Pacman)
			} else {
				cmd = exec.CommandContext(instCtx, "sudo", "-n", "pacman", "-S", "--noconfirm", spec.Pacman)
			}
		} else {
			res.NeedsTerminal = true
			res.Message = "Run the install command in your terminal, then click Re-check."
			res.Runtimes = DetectRuntimes(ctx)
			return res, nil
		}
	}

	cmd.WaitDelay = 2 * time.Second
	out, err := cmd.CombinedOutput()
	res.Output = truncateText(string(out), 4000)
	res.Runtimes = DetectRuntimes(ctx)

	if err != nil {
		res.Installed = false
		res.NeedsTerminal = true
		res.Message = fmt.Sprintf("Automatic install failed (%v). Run the command in a terminal, then click Re-check.", err)
		return res, nil
	}

	for _, rt := range res.Runtimes {
		if rt.Language == language && rt.Available {
			res.Installed = true
			res.Message = spec.Label + " installed successfully."
			return res, nil
		}
	}
	res.Message = "Install finished, but runtime was not detected on PATH."
	return res, nil
}

// RunTestCases compiles (if needed) and runs user code locally against testCases.
func RunTestCases(ctx context.Context, language, code string, testCases []models.CodingTestCase) (*models.CodingRunResponse, error) {
	lang := strings.ToLower(strings.TrimSpace(language))
	if lang == "" {
		lang = "python"
	}
	if len(testCases) == 0 {
		return nil, fmt.Errorf("this problem has no test cases to run")
	}

	tmpDir, err := os.MkdirTemp("", "placement-prep-run-*")
	if err != nil {
		return nil, err
	}
	defer os.RemoveAll(tmpDir)

	resp := &models.CodingRunResponse{
		Language:   lang,
		Compiled:   true,
		TotalCount: len(testCases),
		Results:    []models.CodingTestCaseResult{},
	}

	var runCmdArgs func() (string, []string)

	switch lang {
	case "python":
		pyBin := "python3"
		if _, err := exec.LookPath(pyBin); err != nil {
			if _, err2 := exec.LookPath("python"); err2 == nil {
				pyBin = "python"
			} else {
				return nil, fmt.Errorf("python3 runtime is not installed")
			}
		}
		src := filepath.Join(tmpDir, "solution.py")
		if err := os.WriteFile(src, []byte(code), 0o600); err != nil {
			return nil, err
		}
		runCmdArgs = func() (string, []string) { return pyBin, []string{src} }

	case "cpp":
		if _, err := exec.LookPath("g++"); err != nil {
			return nil, fmt.Errorf("g++ compiler is not installed")
		}
		src := filepath.Join(tmpDir, "main.cpp")
		bin := filepath.Join(tmpDir, "main")
		if runtime.GOOS == "windows" {
			bin += ".exe"
		}
		if err := os.WriteFile(src, []byte(code), 0o600); err != nil {
			return nil, err
		}
		cCtx, cancel := context.WithTimeout(ctx, compileTimeout)
		out, cErr := exec.CommandContext(cCtx, "g++", "-O2", "-std=c++17", src, "-o", bin).CombinedOutput()
		cancel()
		if cErr != nil {
			resp.Compiled = false
			resp.CompileError = truncateText(string(out), 8000)
			return resp, nil
		}
		runCmdArgs = func() (string, []string) { return bin, nil }

	case "c":
		if _, err := exec.LookPath("gcc"); err != nil {
			return nil, fmt.Errorf("gcc compiler is not installed")
		}
		src := filepath.Join(tmpDir, "main.c")
		bin := filepath.Join(tmpDir, "main")
		if runtime.GOOS == "windows" {
			bin += ".exe"
		}
		if err := os.WriteFile(src, []byte(code), 0o600); err != nil {
			return nil, err
		}
		cCtx, cancel := context.WithTimeout(ctx, compileTimeout)
		out, cErr := exec.CommandContext(cCtx, "gcc", "-O2", src, "-o", bin, "-lm").CombinedOutput()
		cancel()
		if cErr != nil {
			resp.Compiled = false
			resp.CompileError = truncateText(string(out), 8000)
			return resp, nil
		}
		runCmdArgs = func() (string, []string) { return bin, nil }

	case "java":
		if _, err := exec.LookPath("javac"); err != nil {
			return nil, fmt.Errorf("Java JDK (javac) is not installed")
		}
		if _, err := exec.LookPath("java"); err != nil {
			return nil, fmt.Errorf("Java runtime (java) is not installed")
		}
		src := filepath.Join(tmpDir, "Main.java")
		if err := os.WriteFile(src, []byte(code), 0o600); err != nil {
			return nil, err
		}
		cCtx, cancel := context.WithTimeout(ctx, compileTimeout)
		out, cErr := exec.CommandContext(cCtx, "javac", src).CombinedOutput()
		cancel()
		if cErr != nil {
			resp.Compiled = false
			resp.CompileError = truncateText(string(out), 8000)
			return resp, nil
		}
		runCmdArgs = func() (string, []string) { return "java", []string{"-cp", tmpDir, "Main"} }

	case "node", "javascript":
		if _, err := exec.LookPath("node"); err != nil {
			return nil, fmt.Errorf("Node.js runtime is not installed")
		}
		src := filepath.Join(tmpDir, "solution.js")
		if err := os.WriteFile(src, []byte(code), 0o600); err != nil {
			return nil, err
		}
		runCmdArgs = func() (string, []string) { return "node", []string{src} }

	default:
		return nil, fmt.Errorf("unsupported execution language: %s", language)
	}

	results := make([]models.CodingTestCaseResult, 0, len(testCases))
	passedCount := 0
	for idx, tc := range testCases {
		exe, args := runCmdArgs()
		rCtx, cancel := context.WithTimeout(ctx, runTimeout)
		cmd := exec.CommandContext(rCtx, exe, args...)
		cmd.Dir = tmpDir
		cmd.Stdin = strings.NewReader(tc.Input)
		var stdoutBuf, stderrBuf limitedBuffer
		stdoutBuf.limit = maxOutputBytes
		stderrBuf.limit = maxOutputBytes
		cmd.Stdout = &stdoutBuf
		cmd.Stderr = &stderrBuf

		start := time.Now()
		rErr := cmd.Run()
		elapsedMS := time.Since(start).Milliseconds()
		cancel()

		timedOut := errors.Is(rCtx.Err(), context.DeadlineExceeded)
		actual := stdoutBuf.String()
		stderrStr := stderrBuf.String()
		if rErr != nil && !timedOut && stderrStr == "" {
			stderrStr = rErr.Error()
		}
		if timedOut && stderrStr == "" {
			stderrStr = fmt.Sprintf("Time limit exceeded (%s)", runTimeout)
		}

		passed := !timedOut && rErr == nil && normalizeOutput(actual) == normalizeOutput(tc.Output)
		if passed {
			passedCount++
		}

		results = append(results, models.CodingTestCaseResult{
			Index:     idx + 1,
			Name:      tc.Name,
			Hidden:    tc.Hidden,
			Input:     tc.Input,
			Expected:  tc.Output,
			Actual:    actual,
			Stderr:    strings.TrimSpace(stderrStr),
			Passed:    passed,
			TimedOut:  timedOut,
			RuntimeMS: elapsedMS,
		})
	}

	resp.Results = results
	resp.PassedCount = passedCount
	resp.AllPassed = passedCount == len(testCases)
	return resp, nil
}

func normalizeOutput(s string) string {
	s = strings.ReplaceAll(s, "\r\n", "\n")
	lines := strings.Split(strings.TrimSpace(s), "\n")
	for i := range lines {
		lines[i] = strings.TrimRight(lines[i], " \t")
	}
	return strings.TrimSpace(strings.Join(lines, "\n"))
}

func truncateText(s string, max int) string {
	if len(s) <= max {
		return s
	}
	return s[:max] + "\n... (truncated)"
}

type limitedBuffer struct {
	buf       bytes.Buffer
	limit     int
	truncated bool
}

func (l *limitedBuffer) Write(p []byte) (int, error) {
	if l.limit <= 0 {
		return l.buf.Write(p)
	}
	rem := l.limit - l.buf.Len()
	if rem <= 0 {
		l.truncated = true
		return len(p), nil
	}
	if len(p) > rem {
		_, _ = l.buf.Write(p[:rem])
		l.truncated = true
		return len(p), nil
	}
	return l.buf.Write(p)
}

func (l *limitedBuffer) String() string {
	s := l.buf.String()
	if l.truncated {
		s += "\n... (output truncated)"
	}
	return s
}

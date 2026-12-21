//go:build windows

package interview

import (
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"unicode/utf16"
	"unsafe"

	"golang.org/x/sys/windows"
)

var (
	kernel32DLL                   = windows.NewLazySystemDLL("kernel32.dll")
	procCreatePseudoConsoleCheck  = kernel32DLL.NewProc("CreatePseudoConsole")
	procUpdateProcThreadAttribute = kernel32DLL.NewProc("UpdateProcThreadAttribute")
)

func ptySupported() (bool, string) {
	if err := procCreatePseudoConsoleCheck.Find(); err != nil {
		return false, ErrPTYUnsupported.Error()
	}
	return true, ""
}

type windowsPTY struct {
	hpc        windows.Handle
	inWrite    windows.Handle
	outRead    windows.Handle
	writeMu    sync.Mutex
	closed     bool
	closeOnce  sync.Once
	outOnce    sync.Once
	procMu     sync.Mutex
	process    windows.Handle
	job        windows.Handle
	procClosed bool
}

func clampCoord(v uint16, def int16) int16 {
	if v == 0 {
		return def
	}
	if v > 32767 {
		return 32767
	}
	return int16(v)
}

func startPTY(binary, dir string, env []string, cols, rows uint16, args ...string) (ptyProcess, error) {
	if ok, msg := ptySupported(); !ok {
		return nil, errors.New(msg)
	}

	var inRead, inWrite, outRead, outWrite windows.Handle
	if err := windows.CreatePipe(&inRead, &inWrite, nil, 0); err != nil {
		return nil, fmt.Errorf("failed to create ConPTY input pipe: %w", err)
	}
	if err := windows.CreatePipe(&outRead, &outWrite, nil, 0); err != nil {
		_ = windows.CloseHandle(inRead)
		_ = windows.CloseHandle(inWrite)
		return nil, fmt.Errorf("failed to create ConPTY output pipe: %w", err)
	}

	var hpc windows.Handle
	size := windows.Coord{
		X: clampCoord(cols, defaultPTYCols),
		Y: clampCoord(rows, defaultPTYRows),
	}
	if err := windows.CreatePseudoConsole(size, inRead, outWrite, 0, &hpc); err != nil {
		_ = windows.CloseHandle(inRead)
		_ = windows.CloseHandle(inWrite)
		_ = windows.CloseHandle(outRead)
		_ = windows.CloseHandle(outWrite)
		return nil, fmt.Errorf("failed to create Windows ConPTY: %w", err)
	}
	// Close the child-side pipe ends in the parent so outRead receives EOF when ConPTY closes.
	_ = windows.CloseHandle(inRead)
	_ = windows.CloseHandle(outWrite)

	cleanupPreLaunch := func() {
		windows.ClosePseudoConsole(hpc)
		_ = windows.CloseHandle(inWrite)
		_ = windows.CloseHandle(outRead)
	}

	attrList, err := windows.NewProcThreadAttributeList(1)
	if err != nil {
		cleanupPreLaunch()
		return nil, fmt.Errorf("failed to allocate ConPTY attribute list: %w", err)
	}
	defer attrList.Delete()

	// PROC_THREAD_ATTRIBUTE_PSEUDOCONSOLE expects the HPCON handle value directly as lpValue.
	r1, _, e1 := procUpdateProcThreadAttribute.Call(
		uintptr(unsafe.Pointer(attrList.List())),
		0,
		windows.PROC_THREAD_ATTRIBUTE_PSEUDOCONSOLE,
		uintptr(hpc),
		unsafe.Sizeof(hpc),
		0,
		0,
	)
	if r1 == 0 {
		cleanupPreLaunch()
		if e1 != nil && e1 != windows.ERROR_SUCCESS {
			return nil, fmt.Errorf("failed to set ConPTY thread attribute: %w", e1)
		}
		return nil, fmt.Errorf("failed to set ConPTY thread attribute")
	}

	var appNamePtr *uint16
	var cmdLineStr string
	var escapedArgs strings.Builder
	for _, a := range args {
		escapedArgs.WriteByte(' ')
		escapedArgs.WriteString(windows.EscapeArg(a))
	}
	ext := strings.ToLower(filepath.Ext(binary))
	if ext == ".cmd" || ext == ".bat" {
		comspec := strings.TrimSpace(os.Getenv("COMSPEC"))
		if comspec == "" {
			comspec = "cmd.exe"
		}
		// /s strips the outermost quotes and preserves inner quotes around the script path.
		cmdLineStr = windows.EscapeArg(comspec) + ` /s /c ""` + binary + `"` + escapedArgs.String() + `"`
	} else {
		appNamePtr, err = windows.UTF16PtrFromString(binary)
		if err != nil {
			cleanupPreLaunch()
			return nil, fmt.Errorf("invalid binary path: %w", err)
		}
		cmdLineStr = windows.EscapeArg(binary) + escapedArgs.String()
	}

	cmdLinePtr, err := windows.UTF16PtrFromString(cmdLineStr)
	if err != nil {
		cleanupPreLaunch()
		return nil, fmt.Errorf("invalid command line: %w", err)
	}

	curDirPtr, err := windows.UTF16PtrFromString(dir)
	if err != nil {
		cleanupPreLaunch()
		return nil, fmt.Errorf("invalid session directory: %w", err)
	}

	envBlock, err := createWindowsEnvBlock(env)
	if err != nil {
		cleanupPreLaunch()
		return nil, fmt.Errorf("failed to encode environment block: %w", err)
	}

	var job windows.Handle
	if j, jobErr := windows.CreateJobObject(nil, nil); jobErr == nil {
		var info windows.JOBOBJECT_EXTENDED_LIMIT_INFORMATION
		info.BasicLimitInformation.LimitFlags = windows.JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
		if _, setErr := windows.SetInformationJobObject(
			j,
			windows.JobObjectExtendedLimitInformation,
			uintptr(unsafe.Pointer(&info)),
			uint32(unsafe.Sizeof(info)),
		); setErr == nil {
			job = j
		} else {
			_ = windows.CloseHandle(j)
		}
	}

	si := &windows.StartupInfoEx{
		StartupInfo: windows.StartupInfo{
			Cb: uint32(unsafe.Sizeof(windows.StartupInfoEx{})),
		},
		ProcThreadAttributeList: attrList.List(),
	}
	var pi windows.ProcessInformation
	flags := uint32(windows.EXTENDED_STARTUPINFO_PRESENT | windows.CREATE_UNICODE_ENVIRONMENT | windows.CREATE_SUSPENDED)
	createErr := windows.CreateProcess(
		appNamePtr,
		cmdLinePtr,
		nil,
		nil,
		false,
		flags,
		&envBlock[0],
		curDirPtr,
		&si.StartupInfo,
		&pi,
	)
	if createErr != nil {
		if job != 0 {
			_ = windows.CloseHandle(job)
		}
		cleanupPreLaunch()
		return nil, fmtErrPTYStart(createErr)
	}

	if job != 0 {
		if assignErr := windows.AssignProcessToJobObject(job, pi.Process); assignErr != nil {
			_ = windows.CloseHandle(job)
			job = 0
		}
	}
	_, _ = windows.ResumeThread(pi.Thread)
	_ = windows.CloseHandle(pi.Thread)

	return &windowsPTY{
		hpc:     hpc,
		inWrite: inWrite,
		outRead: outRead,
		process: pi.Process,
		job:     job,
	}, nil
}

func createWindowsEnvBlock(env []string) ([]uint16, error) {
	entries := make([]string, 0, len(env))
	for _, kv := range env {
		if !strings.Contains(kv, "=") || strings.ContainsRune(kv, 0) {
			continue
		}
		entries = append(entries, kv)
	}
	if len(entries) == 0 {
		return []uint16{0, 0}, nil
	}
	sort.SliceStable(entries, func(i, j int) bool {
		ki, _, _ := strings.Cut(entries[i], "=")
		kj, _, _ := strings.Cut(entries[j], "=")
		return strings.ToLower(ki) < strings.ToLower(kj)
	})
	var b strings.Builder
	for _, kv := range entries {
		b.WriteString(kv)
		b.WriteByte(0)
	}
	b.WriteByte(0)
	return utf16.Encode([]rune(b.String())), nil
}

func (w *windowsPTY) Read(p []byte) (int, error) {
	if len(p) == 0 {
		return 0, nil
	}
	var done uint32
	err := windows.ReadFile(w.outRead, p, &done, nil)
	if err != nil {
		if errors.Is(err, windows.ERROR_BROKEN_PIPE) || errors.Is(err, windows.ERROR_PIPE_NOT_CONNECTED) {
			if done > 0 {
				return int(done), nil
			}
			return 0, io.EOF
		}
		return int(done), err
	}
	if done == 0 {
		return 0, io.EOF
	}
	return int(done), nil
}

func (w *windowsPTY) Write(p []byte) (int, error) {
	w.writeMu.Lock()
	defer w.writeMu.Unlock()

	if w.closed || w.inWrite == 0 || w.inWrite == windows.InvalidHandle {
		return 0, os.ErrClosed
	}
	written := 0
	for written < len(p) {
		var done uint32
		if err := windows.WriteFile(w.inWrite, p[written:], &done, nil); err != nil {
			return written + int(done), err
		}
		if done == 0 {
			return written, io.ErrShortWrite
		}
		written += int(done)
	}
	return written, nil
}

func (w *windowsPTY) Resize(cols, rows uint16) error {
	w.writeMu.Lock()
	defer w.writeMu.Unlock()

	if w.closed || w.hpc == 0 {
		return nil
	}
	size := windows.Coord{
		X: clampCoord(cols, defaultPTYCols),
		Y: clampCoord(rows, defaultPTYRows),
	}
	return windows.ResizePseudoConsole(w.hpc, size)
}

func (w *windowsPTY) Close() error {
	w.closeOnce.Do(func() {
		w.writeMu.Lock()
		w.closed = true
		if w.inWrite != 0 && w.inWrite != windows.InvalidHandle {
			_ = windows.CloseHandle(w.inWrite)
			w.inWrite = windows.InvalidHandle
		}
		hpc := w.hpc
		w.hpc = 0
		w.writeMu.Unlock()

		if hpc != 0 {
			windows.ClosePseudoConsole(hpc)
		}
	})
	return nil
}

func (w *windowsPTY) CloseOutput() error {
	w.outOnce.Do(func() {
		if w.outRead != 0 && w.outRead != windows.InvalidHandle {
			_ = windows.CloseHandle(w.outRead)
			w.outRead = windows.InvalidHandle
		}
	})
	return nil
}

func (w *windowsPTY) Wait() error {
	w.procMu.Lock()
	hProc := w.process
	closed := w.procClosed
	w.procMu.Unlock()

	if closed || hProc == 0 || hProc == windows.InvalidHandle {
		return nil
	}

	event, waitErr := windows.WaitForSingleObject(hProc, windows.INFINITE)
	var exitCode uint32
	if waitErr == nil && event == windows.WAIT_OBJECT_0 {
		_ = windows.GetExitCodeProcess(hProc, &exitCode)
	}

	w.procMu.Lock()
	w.procClosed = true
	if w.job != 0 {
		_ = windows.CloseHandle(w.job)
		w.job = 0
	}
	if w.process != 0 && w.process != windows.InvalidHandle {
		_ = windows.CloseHandle(w.process)
		w.process = windows.InvalidHandle
	}
	w.procMu.Unlock()

	if waitErr != nil {
		return waitErr
	}
	if exitCode != 0 {
		return fmt.Errorf("exit status %d", exitCode)
	}
	return nil
}

func (w *windowsPTY) TerminateGraceful() {
	w.terminateAll()
}

func (w *windowsPTY) TerminateForce() {
	w.terminateAll()
}

func (w *windowsPTY) terminateAll() {
	w.procMu.Lock()
	defer w.procMu.Unlock()
	if w.procClosed {
		return
	}
	if w.job != 0 {
		_ = windows.TerminateJobObject(w.job, 1)
	}
	if w.process != 0 && w.process != windows.InvalidHandle {
		_ = windows.TerminateProcess(w.process, 1)
	}
}

func (w *windowsPTY) IsBenignReadErr(err error) bool {
	return errors.Is(err, io.EOF) ||
		errors.Is(err, os.ErrClosed) ||
		errors.Is(err, windows.ERROR_BROKEN_PIPE) ||
		errors.Is(err, windows.ERROR_PIPE_NOT_CONNECTED) ||
		errors.Is(err, windows.ERROR_NO_DATA)
}

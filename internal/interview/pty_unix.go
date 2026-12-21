//go:build !windows

package interview

import (
	"errors"
	"io"
	"os"
	"os/exec"
	"strings"
	"sync"
	"syscall"

	"github.com/creack/pty"
)

func ptySupported() (bool, string) {
	return true, ""
}

type unixPTY struct {
	cmd       *exec.Cmd
	ptmx      *os.File
	closeOnce sync.Once
}

func startPTY(binary, dir string, env []string, cols, rows uint16, args ...string) (ptyProcess, error) {
	cmd := exec.Command(binary, args...)
	cmd.Dir = dir
	cmd.Env = env

	ptmx, err := pty.StartWithSize(cmd, &pty.Winsize{
		Rows: rows,
		Cols: cols,
	})
	if err != nil {
		return nil, fmtErrPTYStart(err)
	}
	return &unixPTY{
		cmd:  cmd,
		ptmx: ptmx,
	}, nil
}

func (u *unixPTY) Read(p []byte) (int, error) {
	return u.ptmx.Read(p)
}

func (u *unixPTY) Write(p []byte) (int, error) {
	return u.ptmx.Write(p)
}

func (u *unixPTY) Resize(cols, rows uint16) error {
	return pty.Setsize(u.ptmx, &pty.Winsize{Rows: rows, Cols: cols})
}

func (u *unixPTY) Close() error {
	var err error
	u.closeOnce.Do(func() {
		if u.ptmx != nil {
			err = u.ptmx.Close()
		}
	})
	return err
}

func (u *unixPTY) CloseOutput() error {
	return nil
}

func (u *unixPTY) Wait() error {
	return u.cmd.Wait()
}

func (u *unixPTY) TerminateGraceful() {
	if u.cmd != nil && u.cmd.Process != nil && u.cmd.Process.Pid > 0 {
		_ = syscall.Kill(-u.cmd.Process.Pid, syscall.SIGTERM)
	}
}

func (u *unixPTY) TerminateForce() {
	if u.cmd != nil && u.cmd.Process != nil && u.cmd.Process.Pid > 0 {
		_ = syscall.Kill(-u.cmd.Process.Pid, syscall.SIGKILL)
	}
}

func (u *unixPTY) IsBenignReadErr(err error) bool {
	return errors.Is(err, io.EOF) ||
		errors.Is(err, os.ErrClosed) ||
		strings.Contains(strings.ToLower(err.Error()), "input/output error")
}

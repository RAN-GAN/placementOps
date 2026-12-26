//go:build !windows

package codinglab

import (
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"strings"
	"sync"
	"syscall"

	"github.com/creack/pty"
)

type unixContainerPTY struct {
	cmd       *exec.Cmd
	ptmx      *os.File
	closeOnce sync.Once
}

func startContainerPTY(ctx context.Context, binary string, cols, rows uint16, args ...string) (PTYProcess, error) {
	if cols == 0 {
		cols = 100
	}
	if rows == 0 {
		rows = 28
	}
	cmd := exec.CommandContext(ctx, binary, args...)
	ptmx, err := pty.StartWithSize(cmd, &pty.Winsize{
		Rows: rows,
		Cols: cols,
	})
	if err != nil {
		return nil, fmt.Errorf("start container PTY: %w", err)
	}
	return &unixContainerPTY{cmd: cmd, ptmx: ptmx}, nil
}

func (u *unixContainerPTY) Read(p []byte) (int, error) {
	return u.ptmx.Read(p)
}

func (u *unixContainerPTY) Write(p []byte) (int, error) {
	return u.ptmx.Write(p)
}

func (u *unixContainerPTY) Resize(cols, rows uint16) error {
	if cols == 0 {
		cols = 100
	}
	if rows == 0 {
		rows = 28
	}
	return pty.Setsize(u.ptmx, &pty.Winsize{Rows: rows, Cols: cols})
}

func (u *unixContainerPTY) Close() error {
	var err error
	u.closeOnce.Do(func() {
		if u.ptmx != nil {
			err = u.ptmx.Close()
		}
	})
	return err
}

func (u *unixContainerPTY) Wait() error {
	return u.cmd.Wait()
}

func (u *unixContainerPTY) Terminate() {
	if u.cmd != nil && u.cmd.Process != nil && u.cmd.Process.Pid > 0 {
		_ = syscall.Kill(-u.cmd.Process.Pid, syscall.SIGTERM)
		_ = u.cmd.Process.Kill()
	}
}

func (u *unixContainerPTY) IsBenignReadErr(err error) bool {
	return errors.Is(err, io.EOF) ||
		errors.Is(err, os.ErrClosed) ||
		strings.Contains(strings.ToLower(err.Error()), "input/output error")
}

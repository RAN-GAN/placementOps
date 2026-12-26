//go:build windows

package codinglab

import (
	"context"
	"errors"
)

func startContainerPTY(_ context.Context, _ string, _, _ uint16, _ ...string) (PTYProcess, error) {
	return nil, errors.New("interactive Coding Lab PTY is currently supported on Linux/macOS")
}

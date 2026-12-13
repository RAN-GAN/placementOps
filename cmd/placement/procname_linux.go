//go:build linux

package main

import (
	"unsafe"

	"golang.org/x/sys/unix"
)

func setProcessName(name string) {
	if name == "" {
		return
	}
	// Linux TASK_COMM_LEN is 16 bytes including trailing NUL.
	if len(name) > 15 {
		name = name[:15]
	}
	buf := make([]byte, len(name)+1)
	copy(buf, name)
	_ = unix.Prctl(unix.PR_SET_NAME, uintptr(unsafe.Pointer(&buf[0])), 0, 0, 0)
}

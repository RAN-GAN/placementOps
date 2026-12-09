//go:build unix

package updater

import "syscall"

func relaunchProcess(exePath string, args []string, env []string) error {
	argv := make([]string, 0, len(args)+1)
	argv = append(argv, exePath)
	argv = append(argv, args...)
	return syscall.Exec(exePath, argv, env)
}

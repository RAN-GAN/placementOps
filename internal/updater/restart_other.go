//go:build !unix

package updater

import (
	"os"
	"os/exec"
)

func relaunchProcess(exePath string, args []string, env []string) error {
	cmd := exec.Command(exePath, args...)
	cmd.Stdin = os.Stdin
	cmd.Stdout = os.Stdout
	cmd.Stderr = os.Stderr
	cmd.Env = env
	if err := cmd.Start(); err != nil {
		return err
	}
	os.Exit(0)
	return nil
}

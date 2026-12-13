//go:build !linux

package main

func setProcessName(name string) {
	_ = name
}

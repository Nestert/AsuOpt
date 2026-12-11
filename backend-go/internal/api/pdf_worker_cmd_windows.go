package api

import (
	"os/exec"
	"syscall"
)

func configurePDFWorkerProcess(cmd *exec.Cmd) {
	// Keep PDF workers off the server console. A Windows control event sent
	// to the server group must not abort active extraction or rendering
	// before the HTTP and comparison drains complete. CommandContext still
	// kills the worker if its own deadline or cancellation expires.
	const createNoWindow = 0x08000000
	cmd.SysProcAttr = &syscall.SysProcAttr{CreationFlags: createNoWindow}
}

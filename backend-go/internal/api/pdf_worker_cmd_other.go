//go:build !windows

package api

import "os/exec"

func configurePDFWorkerProcess(_ *exec.Cmd) {}

package api

import (
	"context"
	"os/exec"
)

func pdfWorkerCommand(ctx context.Context, name string, args ...string) *exec.Cmd {
	cmd := exec.CommandContext(ctx, name, args...)
	configurePDFWorkerProcess(cmd)
	return cmd
}

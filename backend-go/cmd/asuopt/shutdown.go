package main

import (
	"context"
	"errors"
	"fmt"
	"net"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/Nestert/AsuOpt/backend-go/internal/api"
)

// Drain HTTP handlers before sealing the comparison group.
func serveHTTP(server *http.Server, listener net.Listener, jobs *api.ComparisonJobs, stopFile string) error {
	signalCtx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	// A hidden Windows process has no console to receive Ctrl+C. Only local
	// writers with access to this workspace can request a graceful stop.
	if stopFile != "" {
		if _, err := os.Lstat(stopFile); !os.IsNotExist(err) {
			return fmt.Errorf("stop marker already exists: %s", stopFile)
		}
		go func() {
			ticker := time.NewTicker(500 * time.Millisecond)
			defer ticker.Stop()
			for {
				select {
				case <-signalCtx.Done():
					return
				case <-ticker.C:
					if info, err := os.Lstat(stopFile); err == nil && info.Mode().IsRegular() && info.Size() == 0 {
						stop()
						return
					}
				}
			}
		}()
	}
	served := make(chan error, 1)
	go func() { served <- server.Serve(listener) }()
	fmt.Println("READY http://" + listener.Addr().String())
	select {
	case err := <-served:
		return err
	case <-signalCtx.Done():
	}
	// Subsequent signals may force termination, so a stopped fixture has
	// a separate recovery command for durable PENDING/RUNNING comparisons.
	stop()
	httpCtx, httpCancel := context.WithTimeout(context.Background(), 30*time.Second)
	err := server.Shutdown(httpCtx)
	httpCancel()
	if err != nil {
		_ = server.Close()
		jobs.Seal()
		jobs.Cancel()
		return fmt.Errorf("HTTP drain failed; fixture may require recovery: %w", err)
	}
	if err = <-served; err != nil && !errors.Is(err, http.ErrServerClosed) {
		return err
	}
	jobs.Seal()
	jobCtx, jobCancel := context.WithTimeout(context.Background(), 60*time.Second)
	err = jobs.Wait(jobCtx)
	jobCancel()
	if err == nil {
		if stopFile != "" {
			if info, e := os.Lstat(stopFile); e == nil && info.Mode().IsRegular() && info.Size() == 0 {
				return os.Remove(stopFile)
			}
		}
		return nil
	}
	jobs.Cancel()
	cancelCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if e := jobs.Wait(cancelCtx); e != nil {
		return fmt.Errorf("comparison workers did not stop; fixture requires recovery: %w", e)
	}
	return fmt.Errorf("comparison drain deadline reached; fixture may require recovery: %w", err)
}

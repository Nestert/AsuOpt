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

// serveFixture coordinates termination of a synthetic fixture only. Finish
// admission/HTTP handlers before sealing the comparison group.
func serveFixture(server *http.Server,listener net.Listener,jobs *api.ComparisonJobs)error{
 signalCtx,stop:=signal.NotifyContext(context.Background(),os.Interrupt,syscall.SIGTERM)
 defer stop()
 served:=make(chan error,1)
 go func(){served<-server.Serve(listener)}()
 fmt.Println("READY http://"+listener.Addr().String())
 select{
 case err:=<-served:return err
 case <-signalCtx.Done():
 }
 // Subsequent signals may force termination, so a stopped fixture has
 // a separate recovery command for durable PENDING/RUNNING comparisons.
 stop()
 httpCtx,httpCancel:=context.WithTimeout(context.Background(),30*time.Second)
 err:=server.Shutdown(httpCtx)
 httpCancel()
 if err!=nil{
  _=server.Close()
  jobs.Seal()
  jobs.Cancel()
  return fmt.Errorf("HTTP drain failed; fixture may require recovery: %w",err)
 }
 if err=<-served;err!=nil&&!errors.Is(err,http.ErrServerClosed){return err}
 jobs.Seal()
 jobCtx,jobCancel:=context.WithTimeout(context.Background(),60*time.Second)
 err=jobs.Wait(jobCtx)
 jobCancel()
 if err==nil{return nil}
 jobs.Cancel()
 cancelCtx,cancel:=context.WithTimeout(context.Background(),10*time.Second)
 defer cancel()
 if e:=jobs.Wait(cancelCtx);e!=nil{return fmt.Errorf("comparison workers did not stop; fixture requires recovery: %w",e)}
 return fmt.Errorf("comparison drain deadline reached; fixture may require recovery: %w",err)
}

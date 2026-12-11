package api

import (
 "context"
 "errors"
 "testing"
 "time"
)

func TestComparisonJobsSealWaitsForWork(t *testing.T) {
 jobs := NewComparisonJobs()
 defer jobs.Cancel()
 release := make(chan struct{})
 started := make(chan struct{})
 if !jobs.Submit(func(context.Context) { close(started); <-release }) { t.Fatal("initial comparison refused") }
 <-started
 jobs.Seal()
 if jobs.Submit(func(context.Context) { t.Error("sealed jobs must refuse admission") }) { t.Fatal("admitted work after seal") }
 ctx, cancel := context.WithTimeout(context.Background(), 20*time.Millisecond)
 defer cancel()
 if err := jobs.Wait(ctx); !errors.Is(err,context.DeadlineExceeded) { t.Fatalf("Wait returned early: %v",err) }
 close(release)
 ctx2,cancel2:=context.WithTimeout(context.Background(),time.Second)
 defer cancel2()
 if err:=jobs.Wait(ctx2);err!=nil{t.Fatalf("work did not drain: %v",err)}
}

func TestComparisonJobsCancellationJoinsWorker(t *testing.T) {
 jobs:=NewComparisonJobs()
 done:=make(chan struct{})
 if !jobs.Submit(func(ctx context.Context){<-ctx.Done();close(done)}){t.Fatal("initial comparison refused")}
 jobs.Seal()
 jobs.Cancel()
 ctx,cancel:=context.WithTimeout(context.Background(),time.Second)
 defer cancel()
 if err:=jobs.Wait(ctx);err!=nil{t.Fatalf("cancelled worker not joined: %v",err)}
 select{case <-done:default:t.Fatal("worker not cancelled before return")}
}

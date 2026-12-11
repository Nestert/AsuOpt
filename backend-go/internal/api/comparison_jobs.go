package api

import (
 "context"
 "sync"
)

// ComparisonJobs owns the asynchronous comparison workers of a running fixture
// server. Seal only after HTTP handlers have stopped submitting new work.
type ComparisonJobs struct {
 ctx context.Context
 cancel context.CancelFunc
 mu sync.Mutex
 sealed bool
 active sync.WaitGroup
 done chan struct{}
}

func NewComparisonJobs() *ComparisonJobs {
 ctx,cancel:=context.WithCancel(context.Background())
 return &ComparisonJobs{ctx:ctx,cancel:cancel,done:make(chan struct{})}
}

func (j *ComparisonJobs) Submit(work func(context.Context)) bool {
 j.mu.Lock()
 defer j.mu.Unlock()
 if j.sealed || j.ctx.Err()!=nil { return false }
 j.active.Add(1)
 go func(){defer j.active.Done();work(j.ctx)}()
 return true
}

func (j *ComparisonJobs) Seal() {
 j.mu.Lock()
 defer j.mu.Unlock()
 if j.sealed{return}
 j.sealed=true
 go func(){j.active.Wait();close(j.done)}()
}

func (j *ComparisonJobs) Cancel(){j.cancel()}
func (j *ComparisonJobs) Wait(ctx context.Context) error {
 select{
 case <-j.done:return nil
 case <-ctx.Done():return ctx.Err()
 }
}

func(s Server) scheduleVersionComparison(id int64,base,target version) {
 if s.ComparisonJobs==nil {
  // Direct in-process fixture users retain the previous behavior.
  go s.runVersionComparison(id,base,target)
  return
 }
 // A refused job remains durably PENDING; the stopped-fixture recovery
 // command can pick it up. Never turn lack of admission into DONE or FAILED.
 s.ComparisonJobs.Submit(func(ctx context.Context){_ = s.runVersionComparisonContext(ctx,id,base,target)})
}

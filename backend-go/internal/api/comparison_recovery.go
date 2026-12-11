package api

import(
 "context"
 "database/sql"
 "errors"
 "fmt"
)

// Offline recovery is only exposed by the explicit synthetic-fixture CLI.
// Work is bounded and sequential; finished comparisons are never selected.
type RecoverySummary struct{
 Found int `json:"found"`
 Done int `json:"done"`
 Failed int `json:"failed"`
 Unresolved []int64 `json:"unresolved"`
}
type interruptedComparison struct{id int64;doc,base,target int}
func(s Server) RecoverFixtureComparisons(ctx context.Context)(RecoverySummary,error){
 out:=RecoverySummary{Unresolved:[]int64{}}
 if !s.WriteFixture{return out,fmt.Errorf("fixture writes required")}
 const limit=20
 rows,e:=s.DB.QueryContext(ctx,"SELECT id,document_id,base_version_id,target_version_id FROM document_comparisons WHERE status IN ('PENDING','RUNNING') ORDER BY id LIMIT ?",limit+1);if e!=nil{return out,e}
 jobs:=[]interruptedComparison{}
 for rows.Next(){var j interruptedComparison;if e=rows.Scan(&j.id,&j.doc,&j.base,&j.target);e!=nil{rows.Close();return out,e};jobs=append(jobs,j)}
 e=rows.Err();rows.Close();if e!=nil{return out,e}
 if len(jobs)>limit{return out,fmt.Errorf("recovery scope exceeds %d jobs; inspect fixture before retrying",limit)}
 out.Found=len(jobs)
 for _,j:=range jobs {
  if ctx.Err()!=nil{out.Unresolved=append(out.Unresolved,j.id);continue}
  var base,target version
  e=base.scan(s.DB.QueryRowContext(ctx,"SELECT "+versionColumns+" FROM document_versions WHERE id=?",j.base))
  if e!=nil{if !errors.Is(e,sql.ErrNoRows)&&ctx.Err()==nil{return out,e};out.Unresolved=append(out.Unresolved,j.id);continue}
  e=target.scan(s.DB.QueryRowContext(ctx,"SELECT "+versionColumns+" FROM document_versions WHERE id=?",j.target))
  if e!=nil{if !errors.Is(e,sql.ErrNoRows)&&ctx.Err()==nil{return out,e};out.Unresolved=append(out.Unresolved,j.id);continue}
  if base.doc!=j.doc||target.doc!=j.doc||base.id==target.id{out.Unresolved=append(out.Unresolved,j.id);continue}
  if e=s.runVersionComparisonContext(ctx,j.id,base,target);e!=nil{out.Unresolved=append(out.Unresolved,j.id);continue}
  var status string
  if e=s.DB.QueryRowContext(ctx,"SELECT status FROM document_comparisons WHERE id=?",j.id).Scan(&status);e!=nil{out.Unresolved=append(out.Unresolved,j.id);continue}
  switch status{case "DONE":out.Done++;case "FAILED":out.Failed++;default:out.Unresolved=append(out.Unresolved,j.id)}
 }
 return out,nil
}

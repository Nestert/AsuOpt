package board

import (
 "context"
 "database/sql"
 _ "embed"
 "encoding/json"
 "fmt"
 "strings"
 "time"
)

//go:embed summary.sql
var summarySQL string

type metrics struct { Documents int `json:"documents"`; InReview int `json:"inReview"`; CorrectionActive int `json:"correctionActive"`; Approved int `json:"approved"`; Overdue int `json:"overdue"` }
type Response struct { AsOf string `json:"asOf"`; Date string `json:"date"`; Page int `json:"page"`; Size int `json:"pageSize"`; Total int `json:"total"`; Rows []boardRow `json:"rows"`; Metrics metrics `json:"metrics"` }
type action struct { Kind string `json:"kind"`; UserID *int `json:"userId"`; Count int `json:"count"`; UserName *string `json:"userName"`; Active *bool `json:"active"` }
type remarkCount struct { Open int `json:"open"`; Awaiting int `json:"awaiting"`; Closed int `json:"closed"` }
type boardRow struct {
 DocumentID int `json:"documentId"`; Name string `json:"name"`; VersionID *int `json:"versionId"`; VersionNumber *int `json:"versionNumber"`
 RevisionLabel *string `json:"revisionLabel"`; Status string `json:"status"`; DueDate *string `json:"dueDate"`; Overdue bool `json:"overdue"`
 StageStartedAt *string `json:"stageStartedAt"`; StageElapsedMs *int64 `json:"stageElapsedMs"`; ReviewElapsedMs *int64 `json:"reviewElapsedMs"`; CorrectionElapsedMs *int64 `json:"correctionElapsedMs"`; CorrectionActive bool `json:"correctionActive"`
 ExecutorIDs []int `json:"executorIds"`; ReviewerIDs []int `json:"reviewerIds"`; PendingReviewerIDs []int `json:"pendingReviewerIds"`; Remarks remarkCount `json:"remarks"`; Actions []action `json:"actions"`
}
type docInfo struct { ID int; Name string; Owner sql.NullInt64; Created sql.NullString }
type decision struct { ReviewerID int `json:"reviewerId"`; Decision string `json:"decision"`; DecidedAt string `json:"decidedAt"` }
type review struct { Status string; Label,Due sql.NullString; Executors,Reviewers []int; Decisions []decision }
type version struct { ID,Doc,Number int; Created,Timing sql.NullString; Review *review }
type mark struct { Author int; Status sql.NullString; Assignee sql.NullInt64 }
type person struct { Name string; Active bool }

func ptr[T any](v T)*T{return &v}
func intPtr(v sql.NullInt64)*int{if !v.Valid{return nil};return ptr(int(v.Int64))}
func strPtr(v sql.NullString)*string{if !v.Valid{return nil};return ptr(v.String)}
func iso(t time.Time)string{return t.UTC().Format("2006-01-02T15:04:05.000Z")}
func parseTime(s string)*time.Time{
 if s==""{return nil}
 for _,layout:=range []string{time.RFC3339Nano,"2006-01-02 15:04:05.999999999 -07:00","2006-01-02 15:04:05.999999999Z07:00","2006-01-02 15:04:05.999999999","2006-01-02"} {
  if t,e:=time.Parse(layout,s);e==nil{return &t}
 };return nil
}
func fromNullTime(s sql.NullString)*time.Time{if !s.Valid{return nil};return parseTime(s.String)}
func elapsed(start,end *time.Time)*int64{
 if start==nil||end==nil{return nil};d:=end.UnixMilli()-start.UnixMilli();if d<0{return nil};return ptr(d)
}
func final(r *review)*time.Time{
 if r==nil||(r.Status!="approved"&&r.Status!="returned"){return nil}
 var latest *time.Time
 for _,d:=range r.Decisions{if d.Decision==r.Status{t:=parseTime(d.DecidedAt);if t!=nil&&(latest==nil||t.After(*latest)){latest=t}}}
 return latest
}
func placeholders(ids []int)(string,[]any){
 args:=make([]any,len(ids));tokens:=make([]string,len(ids));for i,id:=range ids{args[i]=id;tokens[i]="?"}
 return strings.Join(tokens,","),args
}
func sameID(a,b *int)bool{return (a==nil&&b==nil)||(a!=nil&&b!=nil&&*a==*b)}
type Params struct { Project, Page, Size, User int; Date, Status string; Overdue, Mine int }

func Build(ctx context.Context,db *sql.DB,p Params)(Response,error){
 return BuildAt(ctx,db,p,time.Now().UTC())
}
func BuildAt(ctx context.Context,db *sql.DB,p Params,now time.Time)(Response,error){
 out:=Response{AsOf:iso(now),Date:p.Date,Page:p.Page,Size:p.Size,Rows:[]boardRow{}}
 var idsJSON string
 e:=db.QueryRowContext(ctx,summarySQL,sql.Named("projectId",p.Project),sql.Named("today",p.Date),sql.Named("status",p.Status),
  sql.Named("overdue",p.Overdue),sql.Named("mine",p.Mine),sql.Named("userId",p.User),
  sql.Named("pageSize",p.Size),sql.Named("offset",(p.Page-1)*p.Size)).
  Scan(&out.Total,&idsJSON,&out.Metrics.Documents,&out.Metrics.InReview,&out.Metrics.CorrectionActive,&out.Metrics.Approved,&out.Metrics.Overdue)
 if e!=nil{return out,e}
 var ids []int;if e=json.Unmarshal([]byte(idsJSON),&ids);e!=nil{return out,e};if len(ids)==0{return out,nil}
 in,args:=placeholders(ids)
 docs:=map[int]docInfo{}
 rr,e:=db.QueryContext(ctx,"SELECT id,name,created_by,CAST(created_at AS TEXT) FROM documents WHERE id IN ("+in+")",args...);if e!=nil{return out,e}
 for rr.Next(){var d docInfo;if e=rr.Scan(&d.ID,&d.Name,&d.Owner,&d.Created);e!=nil{rr.Close();return out,e};docs[d.ID]=d}
 e=rr.Err();rr.Close();if e!=nil{return out,e}
 vv:=map[int][]version{};versionIDs:=[]int{}
 rr,e=db.QueryContext(ctx,`SELECT v.id,v.document_id,v.version_number,CAST(v.created_at AS TEXT),CAST(t.started_at AS TEXT),
 r.status,r.revision_label,CAST(r.due_date AS TEXT),r.executor_ids,r.reviewer_ids,r.decisions
 FROM document_versions v LEFT JOIN document_reviews r ON r.version_id=v.id LEFT JOIN document_review_timings t ON t.version_id=v.id
 WHERE v.document_id IN (`+in+`) ORDER BY v.version_number DESC,v.id DESC`,args...);if e!=nil{return out,e}
 for rr.Next(){var v version;var status,label,due,executors,reviewers,decisions sql.NullString
  if e=rr.Scan(&v.ID,&v.Doc,&v.Number,&v.Created,&v.Timing,&status,&label,&due,&executors,&reviewers,&decisions);e!=nil{rr.Close();return out,e}
  if status.Valid{r:=&review{Status:status.String,Label:label,Due:due,Executors:[]int{},Reviewers:[]int{},Decisions:[]decision{}}
   for _,j:=range []struct{raw sql.NullString;target any}{{executors,&r.Executors},{reviewers,&r.Reviewers},{decisions,&r.Decisions}}{
    if j.raw.Valid{if e=json.Unmarshal([]byte(j.raw.String),j.target);e!=nil{rr.Close();return out,e}}
   };v.Review=r
  };vv[v.Doc]=append(vv[v.Doc],v);versionIDs=append(versionIDs,v.ID)
 };e=rr.Err();rr.Close();if e!=nil{return out,e}
 byVersion:=map[int][]mark{}
 if len(versionIDs)>0{
  // Page size is bounded; version count per page can be large; use bounded chunks.
  for i:=0;i<len(versionIDs);i+=500{end:=i+500;if end>len(versionIDs){end=len(versionIDs)}
   vin,vargs:=placeholders(versionIDs[i:end])
   rr,e=db.QueryContext(ctx,`SELECT a.version_id,a.author_id,r.status,r.assignee_id
     FROM document_annotations a LEFT JOIN document_remarks r ON r.annotation_id=a.id
     WHERE a.version_id IN (`+vin+`) ORDER BY a.id ASC`,vargs...);if e!=nil{return out,e}
   for rr.Next(){var id int;var m mark;if e=rr.Scan(&id,&m.Author,&m.Status,&m.Assignee);e!=nil{rr.Close();return out,e};byVersion[id]=append(byVersion[id],m)}
   e=rr.Err();rr.Close();if e!=nil{return out,e}
  }
 }
 users:=map[int]person{}
 rr,e=db.QueryContext(ctx,"SELECT id,username,is_active FROM users");if e!=nil{return out,e}
 for rr.Next(){var id int;var u person;if e=rr.Scan(&id,&u.Name,&u.Active);e!=nil{rr.Close();return out,e};users[id]=u}
 e=rr.Err();rr.Close();if e!=nil{return out,e}
 for _,id:=range ids{
  d,ok:=docs[id];if !ok{return out,fmt.Errorf("document disappeared: %d",id)}
  row:=boardRow{DocumentID:id,Name:d.Name,Status:"draft",ExecutorIDs:[]int{},ReviewerIDs:[]int{},PendingReviewerIDs:[]int{},Actions:[]action{}}
  versions:=vv[id];var r *review;var reviewStart,stageStart,returnStart *time.Time
  stageStart=fromNullTime(d.Created)
  if len(versions)>0{
   v:=versions[0];row.VersionID=ptr(v.ID);row.VersionNumber=ptr(v.Number);r=v.Review;reviewStart=fromNullTime(v.Timing);stageStart=fromNullTime(v.Created)
  }
  if r!=nil{row.Status=r.Status;row.RevisionLabel=strPtr(r.Label);row.DueDate=strPtr(r.Due);row.ExecutorIDs=r.Executors;row.ReviewerIDs=r.Reviewers}
  decisionEnd:=final(r)
  if row.Status=="in_review"{
   stageStart=reviewStart;row.ReviewElapsedMs=elapsed(reviewStart,&now)
   decided:=map[int]bool{};for _,v:=range r.Decisions{decided[v.ReviewerID]=true};for _,v:=range row.ReviewerIDs{if !decided[v]{row.PendingReviewerIDs=append(row.PendingReviewerIDs,v)}}
  }else if row.Status=="returned"||row.Status=="approved"{stageStart=decisionEnd;row.ReviewElapsedMs=elapsed(reviewStart,decisionEnd)}
  if row.Status=="returned"{returnStart=decisionEnd}else{
   for i:=1;i<len(versions);i++{prior:=versions[i].Review;if prior!=nil&&prior.Status!="draft"{if prior.Status=="returned"{returnStart=final(prior)};break}}
  }
  correctionEnd:=reviewStart;if row.Status=="draft"||row.Status=="returned"{correctionEnd=&now}
  row.CorrectionElapsedMs=elapsed(returnStart,correctionEnd);row.CorrectionActive=returnStart!=nil&&(row.Status=="returned"||row.Status=="draft")
  row.StageElapsedMs=elapsed(stageStart,&now);if stageStart!=nil{row.StageStartedAt=ptr(iso(*stageStart))}
  row.Overdue=row.Status!="approved"&&row.DueDate!=nil&&*row.DueDate<p.Date
  add:=func(kind string,userID *int){
   for i:=range row.Actions{a:=&row.Actions[i];if a.Kind==kind&&sameID(a.UserID,userID){a.Count++;return}}
   a:=action{Kind:kind,UserID:userID,Count:1}
   if userID!=nil{u,ok:=users[*userID];if ok{a.UserName=ptr(u.Name)};a.Active=ptr(ok&&u.Active)}
   row.Actions=append(row.Actions,a)
  }
  if row.Status=="in_review"{for _,u:=range row.PendingReviewerIDs{add("review",ptr(u))}}else if row.Status=="draft"||row.Status=="returned"{
   if len(row.ExecutorIDs)>0{for _,u:=range row.ExecutorIDs{add("develop",ptr(u))}}else{add("assign_revision",intPtr(d.Owner))}
  }
  for _,v:=range versions{for _,m:=range byVersion[v.ID]{
   if m.Status.Valid&&m.Status.String=="closed"{row.Remarks.Closed++;continue}
   if m.Status.Valid&&m.Status.String=="awaiting_verification"{row.Remarks.Awaiting++;add("verify_remark",ptr(m.Author));continue}
   row.Remarks.Open++;if m.Status.Valid{add("correct_remark",intPtr(m.Assignee))}else{add("assign_remark",ptr(m.Author))}
  }}
  out.Rows=append(out.Rows,row)
 }
 return out,nil
}

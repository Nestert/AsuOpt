package api

import(
 "database/sql"
 "encoding/json"
 "errors"
 "io"
 "net/http"
 "strings"
 "time"
 "unicode/utf8"

 "github.com/Nestert/AsuOpt/backend-go/internal/auth"
)

func reviewError(w http.ResponseWriter,status int,code,message string){writeError(w,&requestError{status,code,message})}
func strictBody(w http.ResponseWriter,r *http.Request,keys ...string)(map[string]json.RawMessage,bool){
 r.Body=http.MaxBytesReader(w,r.Body,1<<20)
 decoder:=json.NewDecoder(r.Body);var b map[string]json.RawMessage
 if decoder.Decode(&b)!=nil||b==nil||len(b)!=len(keys){return nil,false}
 var extra any;if decoder.Decode(&extra)!=io.EOF{return nil,false}
 for _,key:=range keys{if _,ok:=b[key];!ok{return nil,false}}
 return b,true
}
func parseIDs(raw json.RawMessage)([]int,bool){
 var ids []int;if json.Unmarshal(raw,&ids)!=nil||ids==nil||len(ids)>100{return nil,false}
 seen:=map[int]bool{};for _,id:=range ids{if id<=0||seen[id]{return nil,false};seen[id]=true}
 return ids,true
}
func containsID(ids []int,id int)bool{for _,v:=range ids{if v==id{return true}};return false}
func encodeJSON(v any)string{b,_:=json.Marshal(v);return string(b)}
func(s Server) reviewContext(w http.ResponseWriter,r *http.Request)(document,int,bool){
 d,ok:=s.documentOrError(w,r);if !ok{return d,0,false}
 id,e:=routeID(r,"versionId");if e!=nil{writeError(w,missing("Версия не найдена"));return d,0,false}
 var n int;e=s.DB.QueryRowContext(r.Context(),"SELECT version_number FROM document_versions WHERE id=? AND document_id=?",id,d.id).Scan(&n)
 if errors.Is(e,sql.ErrNoRows){writeError(w,missing("Версия не найдена"));return d,0,false}
 if e!=nil{writeError(w,internal());return d,0,false};return d,id,true
}
func(s Server) saveReview(w http.ResponseWriter,r *http.Request,u auth.User){
 if !s.allowWrite(w){return};d,id,ok:=s.reviewContext(w,r);if !ok{return}
 b,valid:=strictBody(w,r,"revisionLabel","dueDate","executorIds","reviewerIds","status")
 label,lOK:=projectString(b["revisionLabel"],1,50,true);status,sOK:=projectString(b["status"],1,20,false)
 executor,eOK:=parseIDs(b["executorIds"]);reviewer,rOK:=parseIDs(b["reviewerIds"])
 var due any;dateOK:=string(b["dueDate"])=="null"
 if !dateOK{var date string;if json.Unmarshal(b["dueDate"],&date)==nil{_,e:=time.Parse("2006-01-02",date);dateOK=e==nil;if dateOK{due=date}}}
 for _,v:=range executor{if containsID(reviewer,v){valid=false}}
 if !valid||!lOK||!sOK||!eOK||!rOK||!dateOK||(status!="draft"&&status!="in_review"&&status!="approved"&&status!="returned"){reviewError(w,400,"INVALID_REVIEW","Проверьте ревизию, дату и состав участников");return}
 tx,e:=s.DB.BeginTx(r.Context(),nil);if e!=nil{writeError(w,internal());return};defer tx.Rollback()
 old,e:=queryReview(r.Context(),tx,id);if e!=nil{writeError(w,internal());return}
 if u.Role!="admin"&&(!d.owner.Valid||int(d.owner.Int64)!=u.ID){reviewError(w,403,"FORBIDDEN","Нет прав на изменение ревизии");return}
 started:=old!=nil&&old["status"]!="draft"
 // Once submitted, the caller must echo the existing status. Decisions determine the outcome.
 if started && (u.Role!="admin"||old["status"]!=status){reviewError(w,409,"INVALID_STATUS","Недопустимый переход статуса ревизии");return}
 if !started && status!="draft" && status!="in_review"{reviewError(w,400,"INVALID_REVIEW","Нельзя назначить результат проверки вручную");return}
 if status!="draft"&&(len(executor)==0||len(reviewer)==0){reviewError(w,400,"MISSING_PARTICIPANTS","Назначьте исполнителей и проверяющих");return}
 exJSON,revJSON:=encodeJSON(executor),encodeJSON(reviewer)
 changed:=old==nil||old["revisionLabel"]!=label||old["dueDate"]!=due||string(old["executorIds"].(json.RawMessage))!=exJSON||string(old["reviewerIds"].(json.RawMessage))!=revJSON
 if changed||status=="in_review"{for _,v:=range append(append([]int{},executor...),reviewer...){var active bool;e=tx.QueryRowContext(r.Context(),"SELECT is_active FROM users WHERE id=?",v).Scan(&active);if errors.Is(e,sql.ErrNoRows)||e==nil&&!active{reviewError(w,400,"INVALID_PARTICIPANTS","Выберите активных пользователей");return};if e!=nil{writeError(w,internal());return}}}
 now:=nowSQL()
 if started {
  // Keep the original decisions and timing, including decisions by former reviewers.
  if status!="returned" && string(old["reviewerIds"].(json.RawMessage))!=revJSON {
   var decisions []ReviewDecision
   if json.Unmarshal(old["decisions"].(json.RawMessage),&decisions)!=nil{writeError(w,internal());return}
   status=approvalStatus(reviewer,decisions)
  }
  if changed {
   _,e=tx.ExecContext(r.Context(),"UPDATE document_reviews SET revision_label=?,due_date=?,executor_ids=?,reviewer_ids=?,status=?,updated_at=? WHERE version_id=?",label,due,exJSON,revJSON,status,now,id)
  }
 }else if old==nil{_,e=tx.ExecContext(r.Context(),"INSERT INTO document_reviews(version_id,revision_label,due_date,executor_ids,reviewer_ids,decisions,status,created_at,updated_at) VALUES(?,?,?,?,?,'[]',?,?,?)",id,label,due,exJSON,revJSON,status,now,now)
 }else if changed||old["status"]!=status||string(old["decisions"].(json.RawMessage))!="[]"{_,e=tx.ExecContext(r.Context(),"UPDATE document_reviews SET revision_label=?,due_date=?,executor_ids=?,reviewer_ids=?,decisions='[]',status=?,updated_at=? WHERE version_id=?",label,due,exJSON,revJSON,status,now,id)}
 if e!=nil{writeError(w,internal());return}
 if !started&&status=="in_review"{_,e=tx.ExecContext(r.Context(),"INSERT INTO document_review_timings(version_id,started_at) VALUES(?,?)",id,now);if e!=nil{writeError(w,internal());return}}
 result,e:=queryReview(r.Context(),tx,id);if e!=nil{writeError(w,internal());return};if tx.Commit()!=nil{writeError(w,internal());return};writeJSON(w,200,result)
}
type ReviewDecision struct{ReviewerID int `json:"reviewerId"`;Decision string `json:"decision"`;Comment string `json:"comment"`;DecidedAt string `json:"decidedAt"`}
func approvalStatus(reviewers []int, decisions []ReviewDecision) string {
 approved:=make(map[int]bool)
 for _,d:=range decisions {
  if d.Decision=="approved" { approved[d.ReviewerID]=true }
 }
 for _,id:=range reviewers {
  if !approved[id] { return "in_review" }
 }
 return "approved"
}
func(s Server) decideReview(w http.ResponseWriter,r *http.Request,u auth.User){
 if !s.allowWrite(w){return};_,id,ok:=s.reviewContext(w,r);if !ok{return}
 b,valid:=strictBody(w,r,"decision","comment")
 var decision,comment string;dErr:=json.Unmarshal(b["decision"],&decision);cErr:=json.Unmarshal(b["comment"],&comment);comment=strings.TrimSpace(comment)
 if !valid||dErr!=nil||cErr!=nil||string(b["comment"])=="null"||(decision!="approved"&&decision!="returned")||utf8.RuneCountInString(comment)>2000||(decision=="returned"&&comment==""){reviewError(w,400,"INVALID_DECISION","Укажите решение и причину возврата");return}
 tx,e:=s.DB.BeginTx(r.Context(),nil);if e!=nil{writeError(w,internal());return};defer tx.Rollback()
 old,e:=queryReview(r.Context(),tx,id);if e!=nil{writeError(w,internal());return}
 if old==nil||old["status"]!="in_review"{reviewError(w,409,"REVIEW_NOT_OPEN","Ревизия не на проверке");return}
 var reviewers []int;var decisions []ReviewDecision
 if json.Unmarshal(old["reviewerIds"].(json.RawMessage),&reviewers)!=nil||json.Unmarshal(old["decisions"].(json.RawMessage),&decisions)!=nil{writeError(w,internal());return}
 if !containsID(reviewers,u.ID){reviewError(w,403,"FORBIDDEN","Решение принимает назначенный проверяющий");return}
 for _,d:=range decisions{if d.ReviewerID==u.ID{reviewError(w,409,"ALREADY_DECIDED","Решение уже принято");return}}
 decisions=append(decisions,ReviewDecision{u.ID,decision,comment,time.Now().UTC().Format("2006-01-02T15:04:05.000Z")})
 status:="returned";if decision=="approved"{status=approvalStatus(reviewers,decisions)}
 _,e=tx.ExecContext(r.Context(),"UPDATE document_reviews SET decisions=?,status=?,updated_at=? WHERE version_id=?",encodeJSON(decisions),status,nowSQL(),id);if e!=nil{writeError(w,internal());return}
 result,e:=queryReview(r.Context(),tx,id);if e!=nil{writeError(w,internal());return};if tx.Commit()!=nil{writeError(w,internal());return};writeJSON(w,200,result)
}

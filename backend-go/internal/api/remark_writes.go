package api

import(
 "database/sql"
 "encoding/json"
 "errors"
 "net/http"
 "strings"
 "time"
 "unicode/utf8"

 "github.com/Nestert/AsuOpt/backend-go/internal/auth"
)
type remarkContextData struct{Doc document; Annotation,Version,Author,VersionNumber int}
func(s Server) remarkContext(w http.ResponseWriter,r *http.Request)(remarkContextData,bool){
 d,ok:=s.documentOrError(w,r);out:=remarkContextData{Doc:d};if !ok{return out,false}
 id,e:=routeID(r,"annotationId");if e!=nil{writeError(w,missing("Замечание не найдено"));return out,false}
 e=s.DB.QueryRowContext(r.Context(),"SELECT a.id,a.version_id,a.author_id,v.version_number FROM document_annotations a JOIN document_versions v ON v.id=a.version_id WHERE a.id=? AND v.document_id=?",id,d.id).Scan(&out.Annotation,&out.Version,&out.Author,&out.VersionNumber)
 if errors.Is(e,sql.ErrNoRows){writeError(w,missing("Замечание не найдено"));return out,false};if e!=nil{writeError(w,internal());return out,false}
 return out,true
}
func nowEvent()string{return time.Now().UTC().Format("2006-01-02T15:04:05.000Z")}
func remarkHistory(old map[string]any,event map[string]any)(string,error){
 history:=[]map[string]any{};if old!=nil{if e:=json.Unmarshal(old["history"].(json.RawMessage),&history);e!=nil{return "",e}}
 return encodeJSON(append(history,event)),nil
}
func(s Server) assignRemark(w http.ResponseWriter,r *http.Request,u auth.User){
 if !s.allowWrite(w){return};ctx,ok:=s.remarkContext(w,r);if !ok{return}
 b,valid:=strictBody(w,r,"assigneeId");var assignee int
 if !valid||json.Unmarshal(b["assigneeId"],&assignee)!=nil||assignee<=0{reviewError(w,400,"INVALID_ASSIGNMENT","Выберите исполнителя");return}
 if u.ID!=ctx.Author&&(!ctx.Doc.owner.Valid||int(ctx.Doc.owner.Int64)!=u.ID)&&u.Role!="admin"{reviewError(w,403,"FORBIDDEN","Назначить ответственного может автор замечания или владелец документа");return}
 tx,e:=s.DB.BeginTx(r.Context(),nil);if e!=nil{writeError(w,internal());return};defer tx.Rollback()
 review,e:=queryReview(r.Context(),tx,ctx.Version);if e!=nil{writeError(w,internal());return}
 var executorIDs []int;var active bool
 if review!=nil{if e=json.Unmarshal(review["executorIds"].(json.RawMessage),&executorIDs);e!=nil{writeError(w,internal());return}}
 e=tx.QueryRowContext(r.Context(),"SELECT is_active FROM users WHERE id=?",assignee).Scan(&active)
 if e!=nil&&!errors.Is(e,sql.ErrNoRows){writeError(w,internal());return}
 if !active||!containsID(executorIDs,assignee){reviewError(w,400,"INVALID_ASSIGNEE","Выберите активного исполнителя исходной ревизии");return}
 old,e:=queryRemark(r.Context(),tx,ctx.Annotation);if e!=nil{writeError(w,internal());return}
 if old!=nil&&old["status"]!="open"{reviewError(w,409,"REMARK_STATE","Сначала верните замечание на доработку");return}
 if old!=nil&&old["assigneeId"]==assignee{if tx.Commit()!=nil{writeError(w,internal());return};writeJSON(w,200,old);return}
 history,e:=remarkHistory(old,map[string]any{"action":"assigned","actorId":u.ID,"assigneeId":assignee,"at":nowEvent()});if e!=nil{writeError(w,internal());return}
 now:=nowSQL()
 if old==nil{_,e=tx.ExecContext(r.Context(),"INSERT INTO document_remarks(annotation_id,assignee_id,status,history,created_at,updated_at) VALUES(?,?,'open',?,?,?)",ctx.Annotation,assignee,history,now,now)
 }else{_,e=tx.ExecContext(r.Context(),"UPDATE document_remarks SET assignee_id=?,history=?,updated_at=? WHERE annotation_id=?",assignee,history,now,ctx.Annotation)}
 if e!=nil{writeError(w,internal());return}
 result,e:=queryRemark(r.Context(),tx,ctx.Annotation);if e!=nil{writeError(w,internal());return};if tx.Commit()!=nil{writeError(w,internal());return};if old==nil{delete(result,"correctionComment");delete(result,"correctionPage");delete(result,"correctionVersionId")};writeJSON(w,200,result)
}
func(s Server) verifyRemark(w http.ResponseWriter,r *http.Request,u auth.User){
 if !s.allowWrite(w){return};ctx,ok:=s.remarkContext(w,r);if !ok{return}
 b,valid:=strictBody(w,r,"decision","comment");var decision,comment string
 dErr:=json.Unmarshal(b["decision"],&decision);cErr:=json.Unmarshal(b["comment"],&comment);comment=strings.TrimSpace(comment)
 if !valid||dErr!=nil||cErr!=nil||(decision!="closed"&&decision!="reopened")||comment==""||utf8.RuneCountInString(comment)>2000{reviewError(w,400,"INVALID_VERIFICATION","Укажите решение и комментарий");return}
 if ctx.Author!=u.ID{reviewError(w,403,"FORBIDDEN","Устранение подтверждает автор замечания");return}
 tx,e:=s.DB.BeginTx(r.Context(),nil);if e!=nil{writeError(w,internal());return};defer tx.Rollback()
 old,e:=queryRemark(r.Context(),tx,ctx.Annotation);if e!=nil{writeError(w,internal());return}
 if old==nil||(decision=="closed"&&old["status"]!="awaiting_verification")||(decision=="reopened"&&old["status"]!="awaiting_verification"&&old["status"]!="closed"){reviewError(w,409,"REMARK_STATE","Недопустимый переход состояния замечания");return}
 history,e:=remarkHistory(old,map[string]any{"action":decision,"actorId":u.ID,"at":nowEvent(),"comment":comment});if e!=nil{writeError(w,internal());return}
 status:="open";if decision=="closed"{status="closed"}
 _,e=tx.ExecContext(r.Context(),"UPDATE document_remarks SET status=?,history=?,updated_at=? WHERE annotation_id=?",status,history,nowSQL(),ctx.Annotation);if e!=nil{writeError(w,internal());return}
 result,e:=queryRemark(r.Context(),tx,ctx.Annotation);if e!=nil{writeError(w,internal());return};if tx.Commit()!=nil{writeError(w,internal());return};writeJSON(w,200,result)
}

package api

import (
 "context"
 "database/sql"
 "encoding/json"
 "errors"
 "net/http"
 "strconv"
 "time"

 "github.com/Nestert/AsuOpt/backend-go/internal/auth"
)
func intOrNull(v sql.NullInt64)any{if v.Valid{return v.Int64};return nil}
func strOrNull(v sql.NullString)any{if v.Valid{return v.String};return nil}
func isoTime(v sql.NullString)any{
 if !v.Valid{return nil}
 for _,layout:=range []string{time.RFC3339Nano,"2006-01-02 15:04:05.999999999 -07:00","2006-01-02 15:04:05.999999999Z07:00","2006-01-02 15:04:05.999999999","2006-01-02"}{
  if t,e:=time.Parse(layout,v.String);e==nil{return t.UTC().Format("2006-01-02T15:04:05.000Z")}
 }
 return nil
}
type scanner interface{Scan(...any)error}
type document struct {id,project int;name string;description sql.NullString;owner sql.NullInt64;created,updated sql.NullString}
func (d *document) scan(row scanner)error{return row.Scan(&d.id,&d.project,&d.name,&d.description,&d.owner,&d.created,&d.updated)}
func (d document) value()map[string]any{return map[string]any{"id":d.id,"projectId":d.project,"name":d.name,"description":strOrNull(d.description),"createdBy":intOrNull(d.owner),"createdAt":isoTime(d.created),"updatedAt":isoTime(d.updated)}}
const docColumns="id,project_id,name,description,created_by,CAST(created_at AS TEXT),CAST(updated_at AS TEXT)"
type version struct{id,doc,number int;filename,storage string;mime,comment,created sql.NullString;size,uploader sql.NullInt64}
func(v *version) scan(row scanner)error{return row.Scan(&v.id,&v.doc,&v.number,&v.filename,&v.storage,&v.mime,&v.size,&v.comment,&v.uploader,&v.created)}
func(v version)value()map[string]any{return map[string]any{"id":v.id,"documentId":v.doc,"versionNumber":v.number,"filename":v.filename,"storagePath":v.storage,"mimeType":strOrNull(v.mime),"fileSize":intOrNull(v.size),"changeComment":strOrNull(v.comment),"uploadedBy":intOrNull(v.uploader),"createdAt":isoTime(v.created)}}
const versionColumns="id,document_id,version_number,filename,storage_path,mime_type,file_size,change_comment,uploaded_by,CAST(created_at AS TEXT)"
func(s Server) doc(ctx context.Context,id int)(document,error){var d document;e:=d.scan(s.DB.QueryRowContext(ctx,"SELECT "+docColumns+" FROM documents WHERE id=?",id));return d,e}
func routeID(r *http.Request,key string)(int,error){v,e:=strconv.Atoi(r.PathValue(key));if e!=nil||v<=0{return 0,sql.ErrNoRows};return v,nil}
func (s Server) documentOrError(w http.ResponseWriter,r *http.Request)(document,bool){
 id,e:=routeID(r,"id");if e!=nil{writeError(w,missing("Документ не найден"));return document{},false}
 d,e:=s.doc(r.Context(),id)
 if errors.Is(e,sql.ErrNoRows){writeError(w,missing("Документ не найден"));return d,false}
 if e!=nil{writeError(w,internal());return d,false}
 return d,true
}
func(s Server) registryPage(w http.ResponseWriter,r *http.Request,_ auth.User){
 project,page,size,e:=pageParams(r);if e!=nil{writeError(w,bad("INVALID_PAGE_QUERY","Укажите проект, страницу и размер 1–100"));return}
 ctx:=r.Context();var total int
 if e=s.DB.QueryRowContext(ctx,"SELECT count(*) FROM documents WHERE project_id=?",project).Scan(&total);e!=nil{writeError(w,internal());return}
 rows,e:=s.DB.QueryContext(ctx,`SELECT d.id,d.project_id,d.name,d.description,d.created_by,CAST(d.created_at AS TEXT),CAST(d.updated_at AS TEXT),
   v.id,v.document_id,v.version_number,v.filename,v.file_size,v.mime_type,v.change_comment,CAST(v.created_at AS TEXT),r.revision_label,r.status
 FROM documents d LEFT JOIN document_versions v ON v.id=(SELECT x.id FROM document_versions x WHERE x.document_id=d.id ORDER BY x.version_number DESC,x.id DESC LIMIT 1)
 LEFT JOIN document_reviews r ON r.version_id=v.id WHERE d.project_id=? ORDER BY d.created_at DESC,d.id DESC LIMIT ? OFFSET ?`,project,size,(page-1)*size)
 if e!=nil{writeError(w,internal());return};defer rows.Close()
 out:=[]map[string]any{}
 for rows.Next(){var d document;var vid,vdoc,vnum,fileSize sql.NullInt64;var filename,mime,comment,created,label,status sql.NullString
  if e=rows.Scan(&d.id,&d.project,&d.name,&d.description,&d.owner,&d.created,&d.updated,&vid,&vdoc,&vnum,&filename,&fileSize,&mime,&comment,&created,&label,&status);e!=nil{writeError(w,internal());return}
  item:=d.value();item["latestVersion"]=nil
  if vid.Valid{var review any;if status.Valid{review=map[string]any{"revisionLabel":strOrNull(label),"status":status.String}}
   item["latestVersion"]=map[string]any{"id":vid.Int64,"documentId":intOrNull(vdoc),"versionNumber":intOrNull(vnum),"filename":strOrNull(filename),"fileSize":intOrNull(fileSize),"mimeType":strOrNull(mime),"changeComment":strOrNull(comment),"createdAt":isoTime(created),"review":review}}
  out=append(out,item)
 }
 if rows.Err()!=nil{writeError(w,internal());return}
 writeJSON(w,200,map[string]any{"page":page,"pageSize":size,"total":total,"rows":out})
}
func(s Server) reviewUsers(w http.ResponseWriter,r *http.Request,_ auth.User){
 rows,e:=s.DB.QueryContext(r.Context(),"SELECT id,username FROM users WHERE is_active=1 ORDER BY username ASC");if e!=nil{writeError(w,internal());return};defer rows.Close()
 result:=[]map[string]any{}
 for rows.Next(){var id int;var username string;if rows.Scan(&id,&username)!=nil{writeError(w,internal());return};result=append(result,map[string]any{"id":id,"username":username})}
 if rows.Err()!=nil{writeError(w,internal());return};writeJSON(w,200,result)
}
type rowQuerier interface{QueryRowContext(context.Context,string,...any)*sql.Row}
func(s Server) review(ctx context.Context,id int)(map[string]any,error){return queryReview(ctx,s.DB,id)}
func queryReview(ctx context.Context,q rowQuerier,id int)(map[string]any,error){
 var version int;var label,status,executors,reviewers,decisions string;var due,created,updated sql.NullString
 e:=q.QueryRowContext(ctx,`SELECT version_id,revision_label,CAST(due_date AS TEXT),executor_ids,reviewer_ids,decisions,status,CAST(created_at AS TEXT),CAST(updated_at AS TEXT) FROM document_reviews WHERE version_id=?`,id).
  Scan(&version,&label,&due,&executors,&reviewers,&decisions,&status,&created,&updated)
 if errors.Is(e,sql.ErrNoRows){return nil,nil};if e!=nil{return nil,e}
 for _,v:=range []string{executors,reviewers,decisions}{if !json.Valid([]byte(v)){return nil,errors.New("invalid review JSON")}}
 return map[string]any{"versionId":version,"revisionLabel":label,"dueDate":strOrNull(due),"executorIds":json.RawMessage(executors),"reviewerIds":json.RawMessage(reviewers),
 "status":status,"decisions":json.RawMessage(decisions),"createdAt":isoTime(created),"updatedAt":isoTime(updated)},nil
}
func(s Server) getReview(w http.ResponseWriter,r *http.Request,_ auth.User){
 d,ok:=s.documentOrError(w,r);if !ok{return};id,e:=routeID(r,"versionId");if e!=nil{writeError(w,missing("Версия не найдена"));return}
 var number int;e=s.DB.QueryRowContext(r.Context(),"SELECT version_number FROM document_versions WHERE id=? AND document_id=?",id,d.id).Scan(&number)
 if errors.Is(e,sql.ErrNoRows){writeError(w,missing("Версия не найдена"));return};if e!=nil{writeError(w,internal());return}
 value,e:=s.review(r.Context(),id);if e!=nil{writeError(w,internal());return}
 if value==nil{value=map[string]any{"versionId":id,"revisionLabel":strconv.Itoa(number),"dueDate":nil,"executorIds":[]int{},"reviewerIds":[]int{},"status":"draft","decisions":[]any{}}}
 writeJSON(w,200,value)
}
func(s Server) versions(ctx context.Context,id int,include bool)([]map[string]any,error){
 return s.orderedVersions(ctx,id,include,include)
}
func(s Server) orderedVersions(ctx context.Context,id int,include,descending bool)([]map[string]any,error){
 order:="id ASC";if descending{order="version_number DESC,id DESC"}
 rows,e:=s.DB.QueryContext(ctx,"SELECT "+versionColumns+" FROM document_versions WHERE document_id=? ORDER BY "+order,id);if e!=nil{return nil,e}
 list:=[]version{};for rows.Next(){var v version;if e=v.scan(rows);e!=nil{rows.Close();return nil,e};list=append(list,v)}
 e=rows.Err();rows.Close();if e!=nil{return nil,e}
 out:=[]map[string]any{};for _,v:=range list{
  item:=v.value()
  if include{
   item["uploader"]=nil
   if v.uploader.Valid{var username string;err:=s.DB.QueryRowContext(ctx,"SELECT username FROM users WHERE id=?",v.uploader.Int64).Scan(&username);if err==nil{item["uploader"]=map[string]any{"id":v.uploader.Int64,"username":username}}else if !errors.Is(err,sql.ErrNoRows){return nil,err}}
   review,err:=s.review(ctx,v.id);if err!=nil{return nil,err};item["review"]=review
  };out=append(out,item)
 }
 return out,nil
}
func(s Server) getDocument(w http.ResponseWriter,r *http.Request,_ auth.User){
 d,ok:=s.documentOrError(w,r);if !ok{return};versions,e:=s.versions(r.Context(),d.id,false);if e!=nil{writeError(w,internal());return}
 item:=d.value();item["versions"]=versions;writeJSON(w,200,item)
}
func(s Server) listVersions(w http.ResponseWriter,r *http.Request,_ auth.User){
 d,ok:=s.documentOrError(w,r);if !ok{return};versions,e:=s.versions(r.Context(),d.id,true);if e!=nil{writeError(w,internal());return};writeJSON(w,200,versions)
}

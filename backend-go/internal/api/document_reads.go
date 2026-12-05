package api

import (
 "context"
 "database/sql"
 "encoding/json"
 "errors"
 "net/http"
 "strconv"
 "strings"

 "github.com/Nestert/AsuOpt/backend-go/internal/auth"
)

func (s Server) fullRegistry(w http.ResponseWriter,r *http.Request,_ auth.User) {
 project,e:=strconv.ParseFloat(r.URL.Query().Get("projectId"),64)
 if e!=nil {writeError(w,bad("INVALID_PROJECT_ID","Укажите projectId"));return}
 rows,e:=s.DB.QueryContext(r.Context(),"SELECT "+docColumns+" FROM documents WHERE project_id=? ORDER BY created_at DESC,id DESC",project)
 if e!=nil{writeError(w,internal());return}
 docs:=[]document{}
 for rows.Next(){var d document;if e=d.scan(rows);e!=nil{rows.Close();writeError(w,internal());return};docs=append(docs,d)}
 e=rows.Err();rows.Close();if e!=nil{writeError(w,internal());return}
 out:=[]map[string]any{}
 for _,d:=range docs{
  versions,e:=s.orderedVersions(r.Context(),d.id,true,false);if e!=nil{writeError(w,internal());return}
  item:=d.value();item["versions"]=versions
  var latest map[string]any
  for _,v:=range versions{if latest==nil||v["versionNumber"].(int)>=latest["versionNumber"].(int){latest=v}}
  if latest==nil{item["latestVersion"]=nil}else{item["latestVersion"]=latest}
  out=append(out,item)
 }
 writeJSON(w,200,out)
}
type annotation struct{ id,version,page,author int; shape,points,comment string; created sql.NullString; username sql.NullString }
const annotationColumns="a.id,a.version_id,a.page,a.shape,a.points,a.comment,a.author_id,CAST(a.created_at AS TEXT),u.username"
func(a *annotation) scan(row scanner)error{return row.Scan(&a.id,&a.version,&a.page,&a.shape,&a.points,&a.comment,&a.author,&a.created,&a.username)}
func(a annotation) value()(map[string]any,error){
 if !json.Valid([]byte(a.points)){return nil,errors.New("invalid annotation points")}
 var author any;if a.username.Valid{author=map[string]any{"id":a.author,"username":a.username.String}}
 return map[string]any{"id":a.id,"versionId":a.version,"page":a.page,"shape":a.shape,"points":json.RawMessage(a.points),"comment":a.comment,"authorId":a.author,"createdAt":isoTime(a.created),"author":author},nil
}
func(s Server) annotations(ctx context.Context,query string,args ...any)([]annotation,error){
 rows,e:=s.DB.QueryContext(ctx,"SELECT "+annotationColumns+" FROM document_annotations a LEFT JOIN users u ON u.id=a.author_id "+query+" ORDER BY a.id ASC",args...)
 if e!=nil{return nil,e};defer rows.Close()
 out:=[]annotation{};for rows.Next(){var a annotation;if e=a.scan(rows);e!=nil{return nil,e};out=append(out,a)}
 return out,rows.Err()
}
func(s Server) listAnnotations(w http.ResponseWriter,r *http.Request,_ auth.User){
 page,e:=routeID(r,"page");if e!=nil{writeError(w,bad("INVALID_PAGE","Укажите номер страницы"));return}
 doc,e:=routeID(r,"id");if e!=nil{writeError(w,missing("Версия не найдена"));return}
 version,e:=routeID(r,"versionId");if e!=nil{writeError(w,missing("Версия не найдена"));return}
 var filename string;e=s.DB.QueryRowContext(r.Context(),"SELECT filename FROM document_versions WHERE id=? AND document_id=?",version,doc).Scan(&filename)
 if errors.Is(e,sql.ErrNoRows){writeError(w,missing("Версия не найдена"));return};if e!=nil{writeError(w,internal());return}
 if !strings.HasSuffix(strings.ToLower(filename),".pdf"){writeError(w,bad("NOT_PDF","Документ не является PDF"));return}
 rows,e:=s.annotations(r.Context(),"WHERE a.version_id=? AND a.page=?",version,page);if e!=nil{writeError(w,internal());return}
 out:=[]map[string]any{};for _,a:=range rows{item,e:=a.value();if e!=nil{writeError(w,internal());return};out=append(out,item)}
 writeJSON(w,200,out)
}
func(s Server) remark(ctx context.Context,id int)(map[string]any,error){return queryRemark(ctx,s.DB,id)}
func queryRemark(ctx context.Context,q rowQuerier,id int)(map[string]any,error){
 var annotation,assignee int;var status,history string;var correctionVersion,correctionPage sql.NullInt64;var correctionComment,created,updated sql.NullString
 e:=q.QueryRowContext(ctx,"SELECT annotation_id,assignee_id,status,correction_version_id,correction_page,correction_comment,history,CAST(created_at AS TEXT),CAST(updated_at AS TEXT) FROM document_remarks WHERE annotation_id=?",id).Scan(&annotation,&assignee,&status,&correctionVersion,&correctionPage,&correctionComment,&history,&created,&updated)
 if errors.Is(e,sql.ErrNoRows){return nil,nil};if e!=nil{return nil,e}
 if !json.Valid([]byte(history)){return nil,errors.New("invalid remark history")}
 return map[string]any{"annotationId":annotation,"assigneeId":assignee,"status":status,"correctionVersionId":intOrNull(correctionVersion),"correctionPage":intOrNull(correctionPage),"correctionComment":strOrNull(correctionComment),"history":json.RawMessage(history),"createdAt":isoTime(created),"updatedAt":isoTime(updated)},nil
}
func(s Server) listRemarks(w http.ResponseWriter,r *http.Request,_ auth.User){
 d,ok:=s.documentOrError(w,r);if !ok{return}
 rows,e:=s.DB.QueryContext(r.Context(),"SELECT v.id,v.version_number,v.filename,r.revision_label,r.executor_ids FROM document_versions v LEFT JOIN document_reviews r ON r.version_id=v.id WHERE v.document_id=? ORDER BY v.version_number ASC",d.id)
 if e!=nil{writeError(w,internal());return}
 versions:=[]map[string]any{};executors:=map[int]json.RawMessage{}
 for rows.Next(){
  var id,number int;var filename string;var label,ids sql.NullString
  if e=rows.Scan(&id,&number,&filename,&label,&ids);e!=nil{rows.Close();writeError(w,internal());return}
  versions=append(versions,map[string]any{"id":id,"versionNumber":number,"filename":filename,"revisionLabel":strOrNull(label)})
  executors[id]=json.RawMessage("[]");if ids.Valid{if !json.Valid([]byte(ids.String)){rows.Close();writeError(w,internal());return};executors[id]=json.RawMessage(ids.String)}
 }
 e=rows.Err();rows.Close();if e!=nil{writeError(w,internal());return}
 marks,e:=s.annotations(r.Context(),"JOIN document_versions v ON v.id=a.version_id WHERE v.document_id=?",d.id);if e!=nil{writeError(w,internal());return}
 result:=[]map[string]any{}
 for _,a:=range marks{item,e:=a.value();if e!=nil{writeError(w,internal());return};remark,e:=s.remark(r.Context(),a.id);if e!=nil{writeError(w,internal());return};if remark==nil{item["remark"]=nil}else{item["remark"]=remark};item["executorIds"]=executors[a.version];result=append(result,item)}
 writeJSON(w,200,map[string]any{"creatorId":intOrNull(d.owner),"versions":versions,"rows":result})
}

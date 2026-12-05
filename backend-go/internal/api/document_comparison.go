package api

import (
 "context"
 "database/sql"
 "encoding/json"
 "errors"
 "net/http"
 "time"

 "github.com/Nestert/AsuOpt/backend-go/internal/auth"
 "github.com/Nestert/AsuOpt/backend-go/internal/board"
)

func(s Server) fullBoard(w http.ResponseWriter,r *http.Request,u auth.User){
 q:=r.URL.Query();project,e:=idValue(q.Get("projectId"),0,1_000_000_000)
 now:=time.Now().UTC();today:=q.Get("date");if today==""{today=now.Format("2006-01-02")}
 _,dateErr:=time.Parse("2006-01-02",today)
 if e!=nil||project==0||dateErr!=nil{writeError(w,bad("INVALID_BOARD_QUERY","Укажите проект и календарную дату"));return}
 var exists int;e=s.DB.QueryRowContext(r.Context(),"SELECT count(*) FROM projects WHERE id=?",project).Scan(&exists)
 if e!=nil{writeError(w,internal());return};if exists==0{writeError(w,missing("Проект не найден"));return}
 // The paginated builder supplies exactly the same rows, using a common asOf.
 rows:=[]any{}
 for page:=1;;page++{
  result,e:=board.BuildAt(r.Context(),s.DB,board.Params{Project:project,Page:page,Size:100,User:u.ID,Date:today,Status:"all"},now)
  if e!=nil{writeError(w,internal());return}
  for _,row:=range result.Rows{rows=append(rows,row)}
  if len(rows)>=result.Total||len(result.Rows)==0{break}
 }
 writeJSON(w,200,map[string]any{"asOf":now.Format("2006-01-02T15:04:05.000Z"),"date":today,"rows":rows})
}
func parsedJSON(v sql.NullString)any{
 if !v.Valid{return nil};if json.Valid([]byte(v.String)){return json.RawMessage(v.String)};return v.String
}
func(s Server) comparison(ctx context.Context,documentID,matchID int,byVersion bool)(map[string]any,error){
 query:=`SELECT c.id,c.document_id,c.base_version_id,c.target_version_id,c.status,c.report_text,c.report_json,c.warnings,c.artifacts_path,CAST(c.started_at AS TEXT),CAST(c.finished_at AS TEXT),CAST(c.created_at AS TEXT),
 b.id,b.version_number,b.filename,t.id,t.version_number,t.filename
 FROM document_comparisons c LEFT JOIN document_versions b ON b.id=c.base_version_id LEFT JOIN document_versions t ON t.id=c.target_version_id
 WHERE c.document_id=? AND `
 if byVersion{query+="c.target_version_id=?"}else{query+="c.id=?"}
 query+=" ORDER BY c.id DESC LIMIT 1"
 var id,doc,base,target int;var status string;var report,reportJSON,warnings,artifacts,started,finished,created sql.NullString
 var bid,bnum,tid,tnum sql.NullInt64;var bfile,tfile sql.NullString
 e:=s.DB.QueryRowContext(ctx,query,documentID,matchID).Scan(&id,&doc,&base,&target,&status,&report,&reportJSON,&warnings,&artifacts,&started,&finished,&created,&bid,&bnum,&bfile,&tid,&tnum,&tfile)
 if e!=nil{return nil,e}
 var bv,tv any
 if bid.Valid{bv=map[string]any{"id":bid.Int64,"versionNumber":intOrNull(bnum),"filename":strOrNull(bfile)}}
 if tid.Valid{tv=map[string]any{"id":tid.Int64,"versionNumber":intOrNull(tnum),"filename":strOrNull(tfile)}}
 return map[string]any{"id":id,"documentId":doc,"baseVersionId":base,"targetVersionId":target,"status":status,"reportText":strOrNull(report),"reportJson":parsedJSON(reportJSON),"warnings":parsedJSON(warnings),"artifactsPath":strOrNull(artifacts),"startedAt":isoTime(started),"finishedAt":isoTime(finished),"createdAt":isoTime(created),"baseVersion":bv,"targetVersion":tv},nil
}
func(s Server) getComparison(w http.ResponseWriter,r *http.Request,_ auth.User){
 doc,e:=routeID(r,"id");id,err:=routeID(r,"comparisonId");if e!=nil||err!=nil{writeError(w,missing("Сравнение не найдено"));return}
 result,e:=s.comparison(r.Context(),doc,id,false)
 if errors.Is(e,sql.ErrNoRows){writeError(w,missing("Сравнение не найдено"));return};if e!=nil{writeError(w,internal());return}
 writeJSON(w,200,result)
}
func(s Server) getVersionComparison(w http.ResponseWriter,r *http.Request,_ auth.User){
 doc,e:=routeID(r,"id");id,err:=routeID(r,"versionId");if e!=nil||err!=nil{writeError(w,missing("Версия не найдена"));return}
 var exists int;e=s.DB.QueryRowContext(r.Context(),"SELECT count(*) FROM document_versions WHERE id=? AND document_id=?",id,doc).Scan(&exists)
 if e!=nil{writeError(w,internal());return};if exists==0{writeError(w,missing("Версия не найдена"));return}
 result,e:=s.comparison(r.Context(),doc,id,true)
 if errors.Is(e,sql.ErrNoRows){writeJSON(w,200,nil);return};if e!=nil{writeError(w,internal());return}
 writeJSON(w,200,result)
}

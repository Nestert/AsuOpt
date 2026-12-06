package api

import (
 "database/sql"
 "errors"
 "fmt"
 "mime"
 "net/http"
 "os"
 "path/filepath"

 "github.com/Nestert/AsuOpt/backend-go/internal/auth"
)

// Encode the original filename exactly like encodeURIComponent, without
// placing raw user-supplied characters in the response header.
func attachmentFilename(v string) string {
 out := "attachment; filename*=UTF-8''"
 for _,b := range []byte(v) {
  if b>='a'&&b<='z'||b>='A'&&b<='Z'||b>='0'&&b<='9'||b=='-'||b=='_'||b=='.'||b=='!'||b=='~'||b=='*'||b=='\''||b=='('||b==')' {out+=string(b)} else {out+=fmt.Sprintf("%%%02X",b)}
 }
 return out
}

func(s Server) downloadVersion(w http.ResponseWriter,r *http.Request,_ auth.User){
 doc,e:=routeID(r,"id");id,err:=routeID(r,"versionId")
 if e!=nil||err!=nil{writeError(w,missing("Версия не найдена"));return}
 var v version
 e=v.scan(s.DB.QueryRowContext(r.Context(),"SELECT "+versionColumns+" FROM document_versions WHERE document_id=? AND id=?",doc,id))
 if errors.Is(e,sql.ErrNoRows){writeError(w,missing("Версия не найдена"));return};if e!=nil{writeError(w,internal());return}
 fail:=&requestError{404,"FILE_NOT_FOUND","Файл не найден на диске"}
 root:=filepath.Join(s.FixtureRoot,"uploads","documents");file:=filepath.Join(s.FixtureRoot,v.storage)
 if !inside(root,file){writeError(w,fail);return}
 resolvedRoot,e:=filepath.EvalSymlinks(root);if e!=nil{writeError(w,fail);return}
 resolvedFile,e:=filepath.EvalSymlinks(file);if e!=nil||!inside(resolvedRoot,resolvedFile){writeError(w,fail);return}
 f,e:=os.Open(resolvedFile);if e!=nil{writeError(w,fail);return};defer f.Close()
 info,e:=f.Stat();if e!=nil||!info.Mode().IsRegular(){writeError(w,fail);return}
 contentType:=v.mime.String
 if contentType==""{contentType=mime.TypeByExtension(filepath.Ext(v.filename))}
 if contentType!=""{w.Header().Set("Content-Type",contentType)}
 w.Header().Set("Content-Disposition",attachmentFilename(v.filename))
 http.ServeContent(w,r,v.filename,info.ModTime(),f)
}

func(s Server) downloadComparison(w http.ResponseWriter,r *http.Request,_ auth.User){
 doc,e:=routeID(r,"id");id,err:=routeID(r,"comparisonId")
 if e!=nil||err!=nil{writeError(w,missing("Сравнение не найдено"));return}
 var status string;var report sql.NullString
 e=s.DB.QueryRowContext(r.Context(),"SELECT status,report_text FROM document_comparisons WHERE document_id=? AND id=?",doc,id).Scan(&status,&report)
 if errors.Is(e,sql.ErrNoRows){writeError(w,missing("Сравнение не найдено"));return};if e!=nil{writeError(w,internal());return}
 if status!="DONE"||!report.Valid||report.String==""{writeError(w,&requestError{409,"NOT_READY","Отчёт ещё не готов"});return}
 w.Header().Set("Content-Type","text/plain; charset=utf-8")
 w.Header().Set("Content-Disposition",fmt.Sprintf("attachment; filename=\"comparison_%d.txt\"",id))
 w.WriteHeader(200);_,_=w.Write([]byte(report.String))
}

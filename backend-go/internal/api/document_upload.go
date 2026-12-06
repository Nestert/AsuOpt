package api

import (
 "errors"
 "io"
 "net/http"
 "os"
 "path/filepath"
 "strconv"
 "strings"
 "time"

 "github.com/Nestert/AsuOpt/backend-go/internal/auth"
)

const maxDocumentBytes = 50<<20
func nullableText(v string)any{if v==""{return nil};return v}
func uploadTooLarge(w http.ResponseWriter){writeError(w,&requestError{413,"FILE_TOO_LARGE","Размер файла превышает допустимый лимит"})}

func(s Server) createDocument(w http.ResponseWriter,r *http.Request,u auth.User){
 if !s.allowWrite(w){return}
 r.Body=http.MaxBytesReader(w,r.Body,maxDocumentBytes+(2<<20))
 if e:=r.ParseMultipartForm(1<<20);e!=nil{var tooBig *http.MaxBytesError;if errors.As(e,&tooBig){uploadTooLarge(w)}else{writeError(w,bad("INVALID_MULTIPART","Некорректная форма загрузки"))};return}
 defer r.MultipartForm.RemoveAll()
 name:=r.FormValue("name");if name==""{writeError(w,bad("MISSING_NAME","Поле name обязательно"));return}
 f,h,e:=r.FormFile("file");if e!=nil{writeError(w,bad("MISSING_FILE","Файл обязателен"));return};defer f.Close()
 if h.Size>maxDocumentBytes{uploadTooLarge(w);return}
 project,e:=strconv.Atoi(r.FormValue("projectId"));if e!=nil{writeError(w,bad("INVALID_PROJECT_ID","Укажите projectId"));return}
 filename:=filepath.Base(strings.ReplaceAll(h.Filename,"\\","/"))
 if filename=="."||filename==".."||filename==""{writeError(w,bad("MISSING_FILE","Файл обязателен"));return}
 root:=filepath.Join(s.FixtureRoot,"uploads","documents")
 resolvedRoot,e:=filepath.EvalSymlinks(root);if e!=nil||resolvedRoot!=root{writeError(w,internal());return}
 tx,e:=s.DB.BeginTx(r.Context(),nil);if e!=nil{writeError(w,internal());return};defer tx.Rollback()
 now:=time.Now().UTC().Format("2006-01-02 15:04:05.000 +00:00")
 res,e:=tx.ExecContext(r.Context(),"INSERT INTO documents(project_id,name,description,created_by,created_at,updated_at) VALUES(?,?,?,?,?,?)",project,name,nullableText(r.FormValue("description")),u.ID,now,now)
 if e!=nil{writeError(w,internal());return};id,e:=res.LastInsertId();if e!=nil{writeError(w,internal());return}
 dir:=filepath.Join(root,strconv.FormatInt(id,10))
 if e=os.Mkdir(dir,0700);e!=nil{writeError(w,internal());return}
 committed:=false;defer func(){if !committed{_ = os.RemoveAll(dir)}}()
 dest:=filepath.Join(dir,"v1_"+filename)
 out,e:=os.OpenFile(dest,os.O_WRONLY|os.O_CREATE|os.O_EXCL,0600);if e!=nil{writeError(w,internal());return}
 n,e:=io.Copy(out,io.LimitReader(f,maxDocumentBytes+1));closeErr:=out.Close()
 if n>maxDocumentBytes{uploadTooLarge(w);return};if e!=nil||closeErr!=nil||n!=h.Size{writeError(w,internal());return}
 storage,e:=filepath.Rel(s.FixtureRoot,dest);if e!=nil{writeError(w,internal());return}
 res,e=tx.ExecContext(r.Context(),"INSERT INTO document_versions(document_id,version_number,filename,storage_path,mime_type,file_size,change_comment,uploaded_by,created_at) VALUES(?,?,?,?,?,?,?,?,?)",id,1,filename,storage,nullableText(h.Header.Get("Content-Type")),n,nullableText(r.FormValue("changeComment")),u.ID,now)
 if e!=nil{writeError(w,internal());return};vid,e:=res.LastInsertId();if e!=nil{writeError(w,internal());return}
 var d document;var v version
 e=d.scan(tx.QueryRowContext(r.Context(),"SELECT "+docColumns+" FROM documents WHERE id=?",id));if e!=nil{writeError(w,internal());return}
 e=v.scan(tx.QueryRowContext(r.Context(),"SELECT "+versionColumns+" FROM document_versions WHERE id=?",vid));if e!=nil{writeError(w,internal());return}
 if e=tx.Commit();e!=nil{writeError(w,internal());return};committed=true
 value:=d.value();value["latestVersion"]=v.value();writeJSON(w,201,value)
}

package api

import (
 "database/sql"
 "errors"
 "net/http"
 "os"
 "path/filepath"
 "strconv"

 "github.com/Nestert/AsuOpt/backend-go/internal/auth"
)

// Fixture-only document deletion. Move the files aside before committing,
// so a failed DB deletion does not erase the source document.
func(s Server) deleteDocument(w http.ResponseWriter,r *http.Request,_ auth.User){
 if !s.allowWrite(w){return}
 id,e:=routeID(r,"id");if e!=nil{writeError(w,missing("Документ не найден"));return}
 tx,e:=s.DB.BeginTx(r.Context(),nil);if e!=nil{writeError(w,internal());return};defer tx.Rollback()
 var actual int;e=tx.QueryRowContext(r.Context(),"SELECT id FROM documents WHERE id=?",id).Scan(&actual)
 if errors.Is(e,sql.ErrNoRows){writeError(w,missing("Документ не найден"));return};if e!=nil{writeError(w,internal());return}
 var reviewed int;e=tx.QueryRowContext(r.Context(),"SELECT count(*) FROM document_versions v JOIN document_reviews r ON r.version_id=v.id WHERE v.document_id=?",id).Scan(&reviewed)
 if e!=nil{writeError(w,internal());return}
 if reviewed>0{writeError(w,&requestError{409,"DOCUMENT_REVIEWED","Документ с карточкой ревизии нельзя удалить"});return}
 var active int;e=tx.QueryRowContext(r.Context(),"SELECT count(*) FROM document_comparisons WHERE document_id=? AND status IN ('PENDING','RUNNING')",id).Scan(&active)
 if e!=nil{writeError(w,internal());return}
 if active>0{writeError(w,&requestError{409,"COMPARISON_RUNNING","Сравнение ещё выполняется"});return}
 root:=filepath.Join(s.FixtureRoot,"uploads","documents");resolved,e:=filepath.EvalSymlinks(root);if e!=nil||resolved!=root{writeError(w,internal());return}
 dir:=filepath.Join(root,strconv.Itoa(id))
 var quarantine string
 if info,e:=os.Lstat(dir);e==nil{
  if !info.IsDir()||info.Mode()&os.ModeSymlink!=0{writeError(w,internal());return}
  quarantine,e=os.MkdirTemp(root,".deleted-");if e!=nil{writeError(w,internal());return}
  if e=os.Rename(dir,filepath.Join(quarantine,"files"));e!=nil{_ = os.Remove(quarantine);writeError(w,internal());return}
 }else if !os.IsNotExist(e){writeError(w,internal());return}
 committed:=false
 defer func(){if quarantine!=""{if committed{_ = os.RemoveAll(quarantine)}else if os.Rename(filepath.Join(quarantine,"files"),dir)==nil{_ = os.Remove(quarantine)}}}()
 if _,e=tx.ExecContext(r.Context(),"DELETE FROM documents WHERE id=?",id);e!=nil{writeError(w,internal());return}
 if e=tx.Commit();e!=nil{writeError(w,internal());return};committed=true
 writeJSON(w,200,map[string]string{"message":"Документ удалён"})
}

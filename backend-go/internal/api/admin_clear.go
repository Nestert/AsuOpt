package api

import (
 "net/http"

 "github.com/Nestert/AsuOpt/backend-go/internal/auth"
)

// These administrative operations are enabled only for marked synthetic fixtures.
// They leave SQLite foreign-key checking enabled, and count/delete atomically.
func(s Server) clearReferences(w http.ResponseWriter,r *http.Request,u auth.User){
 if u.Role!="admin"{writeError(w,&requestError{403,"FORBIDDEN","Требуются права администратора"});return}
 if !s.allowWrite(w){return}
 ctx:=r.Context();tx,e:=s.DB.BeginTx(ctx,nil);if e!=nil{writeError(w,internal());return};defer tx.Rollback()
 counts:=map[string]int{}
 for _,row:=range []struct{label,table string}{{"kip","kips"},{"zra","zras"},{"references","device_references"}}{
  var n int
  if e=tx.QueryRowContext(ctx,"SELECT COUNT(*) FROM "+row.table).Scan(&n);e!=nil{writeError(w,internal());return}
  counts[row.label]=n
  if _,e=tx.ExecContext(ctx,"DELETE FROM "+row.table);e!=nil{writeError(w,internal());return}
 }
 if e=tx.Commit();e!=nil{writeError(w,internal());return}
 writeJSON(w,200,map[string]any{"message":"Справочники устройств успешно очищены","deletedCounts":counts})
}

func(s Server) clearDevices(w http.ResponseWriter,r *http.Request,u auth.User){
 if u.Role!="admin"{writeError(w,&requestError{403,"FORBIDDEN","Требуются права администратора"});return}
 if !s.allowWrite(w){return}
 ctx:=r.Context();tx,e:=s.DB.BeginTx(ctx,nil);if e!=nil{writeError(w,internal());return};defer tx.Rollback()
 var n int
 if e=tx.QueryRowContext(ctx,"SELECT COUNT(*) FROM devices").Scan(&n);e!=nil{writeError(w,internal());return}
 if _,e=tx.ExecContext(ctx,"DELETE FROM device_signals");e!=nil{writeError(w,internal());return}
 if _,e=tx.ExecContext(ctx,"DELETE FROM devices");e!=nil{writeError(w,internal());return}
 if e=tx.Commit();e!=nil{writeError(w,internal());return}
 writeJSON(w,200,map[string]any{"message":"База данных успешно очищена","deletedCount":n})
}

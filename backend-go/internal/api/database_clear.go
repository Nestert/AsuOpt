package api

import (
 "net/http"

 "github.com/Nestert/AsuOpt/backend-go/internal/auth"
)

// Administrative maintenance is not a general SQL interface. Only an explicitly
// marked synthetic database can be modified, and protected records are excluded.
func(s Server) clearDatabaseTable(w http.ResponseWriter,r *http.Request,u auth.User){
 if u.Role!="admin"{writeError(w,&requestError{403,"FORBIDDEN","Требуются права администратора"});return}
 name:=r.PathValue("tableName")
 switch name{
 case "users","projects":
  writeJSON(w,409,map[string]any{"success":false,"message":"Системные таблицы нельзя очищать этим маршрутом"});return
 case "signals","device_signals","device_type_signals","devices","device_references","kips","zras","signal_categories":
 default:projectValidation(w);return
 }
 if !s.allowWrite(w){return}
 ctx:=r.Context();tx,e:=s.DB.BeginTx(ctx,nil);if e!=nil{writeError(w,internal());return};defer tx.Rollback()
 // Older fixtures can lack these two optional engineering tables.
 if name=="device_type_signals"||name=="signal_categories"{
  var exists int
  if e=tx.QueryRowContext(ctx,"SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name=?)",name).Scan(&exists);e!=nil{writeError(w,internal());return}
  if exists==0{if e=tx.Commit();e!=nil{writeError(w,internal());return};writeJSON(w,200,map[string]any{"success":true,"message":"Таблица "+name+" успешно очищена","deletedCount":0});return}
 }
 var count int
 // name is selected exclusively from the fixed allowlist above.
 if e=tx.QueryRowContext(ctx,"SELECT COUNT(*) FROM "+name).Scan(&count);e!=nil{writeError(w,internal());return}
 if name=="device_references"{
  var linked int
  if e=tx.QueryRowContext(ctx,"SELECT (SELECT COUNT(*) FROM kips)+(SELECT COUNT(*) FROM zras)").Scan(&linked);e!=nil{writeError(w,internal());return}
  if linked!=0{writeJSON(w,409,map[string]any{"success":false,"message":"Сначала проверьте связанные карточки КИП и ЗРА"});return}
 }
 if name=="signals"||name=="devices"{
  if _,e=tx.ExecContext(ctx,"DELETE FROM device_signals");e!=nil{writeError(w,internal());return}
 }
 if _,e=tx.ExecContext(ctx,"DELETE FROM "+name);e!=nil{writeError(w,internal());return}
 var sequenceExists int
 if e=tx.QueryRowContext(ctx,"SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='sqlite_sequence')").Scan(&sequenceExists);e!=nil{writeError(w,internal());return}
 if sequenceExists!=0{if _,e=tx.ExecContext(ctx,"DELETE FROM sqlite_sequence WHERE name=?",name);e!=nil{writeError(w,internal());return}}
 if e=tx.Commit();e!=nil{writeError(w,internal());return}
 writeJSON(w,200,map[string]any{"success":true,"message":"Таблица "+name+" успешно очищена","deletedCount":count})
}

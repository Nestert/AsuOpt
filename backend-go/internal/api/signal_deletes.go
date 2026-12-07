package api

import (
 "net/http"

 "github.com/Nestert/AsuOpt/backend-go/internal/auth"
)

func(s Server) deleteSignal(w http.ResponseWriter,r *http.Request,_ auth.User){
 if !s.allowWrite(w){return}
 fail:=func(){signalWriteError(w,500,"Ошибка при удалении сигнала")}
 id,e:=routeID(r,"id");if e!=nil{signalWriteError(w,404,"Сигнал не найден");return}
 ctx:=r.Context();tx,e:=s.DB.BeginTx(ctx,nil);if e!=nil{fail();return};defer tx.Rollback()
 var exists int
 if e=tx.QueryRowContext(ctx,"SELECT EXISTS(SELECT 1 FROM signals WHERE id=?)",id).Scan(&exists);e!=nil{fail();return}
 if exists==0{signalWriteError(w,404,"Сигнал не найден");return}
 if _,e=tx.ExecContext(ctx,"DELETE FROM device_signals WHERE signalId=?",id);e!=nil{fail();return}
 if _,e=tx.ExecContext(ctx,"DELETE FROM signals WHERE id=?",id);e!=nil{fail();return}
 if e=tx.Commit();e!=nil{fail();return}
 writeJSON(w,200,map[string]string{"message":"Сигнал успешно удален"})
}
func(s Server) clearSignals(w http.ResponseWriter,r *http.Request,u auth.User){
 if u.Role!="admin"{writeError(w,&requestError{403,"FORBIDDEN","Требуются права администратора"});return}
 if !s.allowWrite(w){return}
 fail:=func(){writeJSON(w,500,map[string]any{"success":false,"message":"Ошибка сервера при удалении сигналов"})}
 ctx:=r.Context();tx,e:=s.DB.BeginTx(ctx,nil);if e!=nil{fail();return};defer tx.Rollback()
 var count int
 if e=tx.QueryRowContext(ctx,"SELECT COUNT(*) FROM signals").Scan(&count);e!=nil{fail();return}
 if _,e=tx.ExecContext(ctx,"DELETE FROM device_signals");e!=nil{fail();return}
 if _,e=tx.ExecContext(ctx,"DELETE FROM signals");e!=nil{fail();return}
 if e=tx.Commit();e!=nil{fail();return}
 writeJSON(w,200,map[string]any{"success":true,"message":"Все сигналы успешно удалены","deletedCount":count})
}

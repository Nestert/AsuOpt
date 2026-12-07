package api

import (
 "database/sql"
 "encoding/json"
 "net/http"
 "strconv"

 "github.com/Nestert/AsuOpt/backend-go/internal/auth"
)

func linkInt(raw json.RawMessage)(int,bool){
 var n int
 if len(raw)==0||string(raw)=="null"{return 0,false}
 if json.Unmarshal(raw,&n)==nil{return n,true}
 var v string
 if json.Unmarshal(raw,&v)==nil{n,e:=strconv.Atoi(v);return n,e==nil}
 return 0,false
}

func(s Server) assignSignal(w http.ResponseWriter,r *http.Request,_ auth.User){
 if !s.allowWrite(w){return}
 fail:=func(){signalWriteError(w,500,"Ошибка при назначении сигнала устройству")}
 b,ok:=projectObject(w,r);if !ok{return}
 device,dok:=linkInt(b["deviceId"]);signal,sok:=linkInt(b["signalId"])
 count,co:=linkInt(b["count"])
 if !dok{signalWriteError(w,404,"Устройство не найдено");return}
 if !sok{signalWriteError(w,404,"Сигнал не найден");return}
 if !co{if _,present:=b["count"];present{fail();return}}
 ctx:=r.Context();tx,e:=s.DB.BeginTx(ctx,nil);if e!=nil{fail();return};defer tx.Rollback()
 var actual,ref,signalExists int
 if e=tx.QueryRowContext(ctx,"SELECT EXISTS(SELECT 1 FROM devices WHERE id=?),EXISTS(SELECT 1 FROM device_references WHERE id=?),EXISTS(SELECT 1 FROM signals WHERE id=?)",device,device,signal).Scan(&actual,&ref,&signalExists);e!=nil{fail();return}
 if actual==0&&ref==0{signalWriteError(w,404,"Устройство не найдено");return}
 if signalExists==0{signalWriteError(w,404,"Сигнал не найден");return}
 stamp:=nowSQL()
 if actual==0{
  if _,e=tx.ExecContext(ctx,"INSERT INTO devices(id,systemCode,equipmentCode,lineNumber,cabinetName,deviceDesignation,deviceType,description,parentId,project_id,createdAt,updatedAt) SELECT id,COALESCE(NULLIF(deviceType,''),'Unknown'),'Auto','Auto','Auto',posDesignation,deviceType,COALESCE(description,''),NULL,1,?,? FROM device_references WHERE id=?",stamp,stamp,device);e!=nil{fail();return}
 }
 var id,previous int
 e=tx.QueryRowContext(ctx,"SELECT id,count FROM device_signals WHERE deviceId=? AND signalId=? ORDER BY id LIMIT 1",device,signal).Scan(&id,&previous)
 if e==sql.ErrNoRows{
  result,err:=tx.ExecContext(ctx,"INSERT INTO device_signals(deviceId,signalId,count,createdAt,updatedAt) VALUES(?,?,?,?,?)",device,signal,count,stamp,stamp);if err!=nil{fail();return};last,err:=result.LastInsertId();if err!=nil{fail();return};id=int(last)
 }else if e!=nil{fail();return}else if _,present:=b["count"];present&&previous!=count{
  if _,e=tx.ExecContext(ctx,"UPDATE device_signals SET count=?,updatedAt=? WHERE id=?",count,stamp,id);e!=nil{fail();return}
 }
 if _,e=tx.ExecContext(ctx,"UPDATE signals SET totalCount=(SELECT COALESCE(SUM(count),0) FROM device_signals WHERE signalId=?),updatedAt=? WHERE id=? AND totalCount<>(SELECT COALESCE(SUM(count),0) FROM device_signals WHERE signalId=?)",signal,stamp,signal,signal);e!=nil{fail();return}
 var created,updated sql.NullString
 if e=tx.QueryRowContext(ctx,"SELECT count,CAST(createdAt AS TEXT),CAST(updatedAt AS TEXT) FROM device_signals WHERE id=?",id).Scan(&count,&created,&updated);e!=nil{fail();return}
 if e=tx.Commit();e!=nil{fail();return}
 writeJSON(w,200,map[string]any{"id":id,"deviceId":device,"signalId":signal,"count":count,"createdAt":isoTime(created),"updatedAt":isoTime(updated)})
}

func(s Server) removeSignal(w http.ResponseWriter,r *http.Request,_ auth.User){
 if !s.allowWrite(w){return}
 fail:=func(){signalWriteError(w,500,"Ошибка при удалении назначения сигнала")}
 device,e:=routeID(r,"deviceId");if e!=nil{signalWriteError(w,404,"Устройство не найдено");return}
 signal,e:=routeID(r,"signalId");if e!=nil{signalWriteError(w,404,"Назначение не найдено");return}
 ctx:=r.Context();tx,e:=s.DB.BeginTx(ctx,nil);if e!=nil{fail();return};defer tx.Rollback()
 var exists,id int
 if e=tx.QueryRowContext(ctx,"SELECT EXISTS(SELECT 1 FROM devices WHERE id=? UNION ALL SELECT 1 FROM device_references WHERE id=?)",device,device).Scan(&exists);e!=nil{fail();return}
 if exists==0{signalWriteError(w,404,"Устройство не найдено");return}
 e=tx.QueryRowContext(ctx,"SELECT id FROM device_signals WHERE deviceId=? AND signalId=? ORDER BY id LIMIT 1",device,signal).Scan(&id)
 if e==sql.ErrNoRows{signalWriteError(w,404,"Назначение не найдено");return};if e!=nil{fail();return}
 if _,e=tx.ExecContext(ctx,"DELETE FROM device_signals WHERE id=?",id);e!=nil{fail();return}
 if _,e=tx.ExecContext(ctx,"UPDATE signals SET totalCount=(SELECT COALESCE(SUM(count),0) FROM device_signals WHERE signalId=?),updatedAt=? WHERE id=? AND totalCount<>(SELECT COALESCE(SUM(count),0) FROM device_signals WHERE signalId=?)",signal,nowSQL(),signal,signal);e!=nil{fail();return}
 if e=tx.Commit();e!=nil{fail();return}
 writeJSON(w,200,map[string]string{"message":"Назначение успешно удалено"})
}

package api

import (
 "database/sql"
 "fmt"
 "net/http"
 "strconv"
 "strings"

 "github.com/Nestert/AsuOpt/backend-go/internal/auth"
)

// This is a documentation fixture only. Do not silently equate references with
// unrelated devices sharing an integer ID or infer wiring from substrings.
func normalizedImportCategory(v string) string { return strings.ToLower(strings.Join(strings.Fields(v)," ")) }

type importReference struct { id,project int64; designation,kind,description string; keys map[string]bool }

func(s Server) importAssignByType(w http.ResponseWriter,r *http.Request,u auth.User){s.importAssign(w,r,u,false)}
func(s Server) importAssignAll(w http.ResponseWriter,r *http.Request,u auth.User){s.importAssign(w,r,u,true)}
func(s Server) importAssign(w http.ResponseWriter,r *http.Request,u auth.User,all bool){
 if !importAdmin(w,u)||!s.allowWrite(w){return}
 fail:=func(status int,msg string){writeJSON(w,status,map[string]any{"success":false,"message":msg})}
 pid:=int64(0);if v:=r.URL.Query().Get("projectId");v!=""{n,e:=strconv.ParseInt(v,10,64);if e!=nil||n<=0{projectValidation(w);return};pid=n}
 category:=r.PathValue("deviceType");if !all&&normalizedImportCategory(category)==""{projectValidation(w);return}
 ctx:=r.Context();tx,e:=s.DB.BeginTx(ctx,nil);if e!=nil{fail(500,"Ошибка при назначении сигналов");return};defer tx.Rollback()
 var categories []string;signals:=map[string][]int64{}
 rows,e:=tx.QueryContext(ctx,"SELECT id,category FROM signals WHERE category IS NOT NULL AND category<>'' ORDER BY id");if e!=nil{fail(500,"Ошибка при назначении сигналов");return}
 for rows.Next(){var id int64;var c string;if rows.Scan(&id,&c)!=nil{rows.Close();fail(500,"Ошибка при назначении сигналов");return};if !all&&c!=category||normalizedImportCategory(c)==""{continue};if _,ok:=signals[c];!ok{categories=append(categories,c)};signals[c]=append(signals[c],id)}
 e=rows.Err();rows.Close();if e!=nil{fail(500,"Ошибка при назначении сигналов");return}
 if len(categories)==0{if all{fail(200,"Не найдены категории или типы подключения сигналов для назначения")}else{fail(200,fmt.Sprintf("Сигналы для типа устройства %q не найдены",category))};return}
 refs:=[]importReference{};byID:=map[int64]int{}
 rows,e=tx.QueryContext(ctx,"SELECT id,project_id,posDesignation,deviceType,COALESCE(description,'') FROM device_references WHERE (?=0 OR project_id=?) ORDER BY id",pid,pid);if e!=nil{fail(500,"Ошибка при назначении сигналов");return}
 for rows.Next(){var v importReference;if rows.Scan(&v.id,&v.project,&v.designation,&v.kind,&v.description)!=nil{rows.Close();fail(500,"Ошибка при назначении сигналов");return};v.keys=map[string]bool{};byID[v.id]=len(refs);refs=append(refs,v)}
 e=rows.Err();rows.Close();if e!=nil{fail(500,"Ошибка при назначении сигналов");return}
 for _,q:=range []string{"SELECT deviceReferenceId,category FROM zras WHERE category IS NOT NULL","SELECT deviceReferenceId,connectionScheme FROM kips WHERE connectionScheme IS NOT NULL"}{
  rows,e=tx.QueryContext(ctx,q);if e!=nil{fail(500,"Ошибка при назначении сигналов");return}
  for rows.Next(){var id int64;var key string;if rows.Scan(&id,&key)!=nil{rows.Close();fail(500,"Ошибка при назначении сигналов");return};if i,ok:=byID[id];ok&&normalizedImportCategory(key)!=""{refs[i].keys[normalizedImportCategory(key)]=true}}
  e=rows.Err();rows.Close();if e!=nil{fail(500,"Ошибка при назначении сигналов");return}
 }
 stamp:=nowSQL();total,success,failed:=int64(0),0,0
 for _,c:=range categories{
  key:=normalizedImportCategory(c);matched:=false
  for _,v:=range refs{
   kind:=normalizedImportCategory(v.kind)
   if !v.keys[key]&&(all||!(kind==key||key=="уровнемер"&&kind=="сигнализатор уровня")){continue}
   matched=true
   var project int64;var designation string
   e=tx.QueryRowContext(ctx,"SELECT project_id,deviceDesignation FROM devices WHERE id=?",v.id).Scan(&project,&designation)
   if e==sql.ErrNoRows{
    if _,e=tx.ExecContext(ctx,"INSERT INTO devices(id,systemCode,equipmentCode,lineNumber,cabinetName,deviceDesignation,deviceType,description,parentId,project_id,createdAt,updatedAt) VALUES(?,?,'Auto','Auto','Auto',?,?,?,NULL,?,?,?)",v.id,v.kind,v.designation,v.kind,v.description,v.project,stamp,stamp);e!=nil{fail(500,"Ошибка при назначении сигналов");return}
   }else if e!=nil{fail(500,"Ошибка при назначении сигналов");return}else if project!=v.project||designation!=v.designation{
    fail(409,"Конфликт идентификатора устройства и справочника");return
   }
   for _,id:=range signals[c]{
    result,e:=tx.ExecContext(ctx,"INSERT INTO device_signals(deviceId,signalId,count,createdAt,updatedAt) SELECT ?,?,1,?,? WHERE NOT EXISTS(SELECT 1 FROM device_signals WHERE deviceId=? AND signalId=?)",v.id,id,stamp,stamp,v.id,id);if e!=nil{fail(500,"Ошибка при назначении сигналов");return}
    n,e:=result.RowsAffected();if e!=nil{fail(500,"Ошибка при назначении сигналов");return};total+=n
   }
  }
  if matched{success++}else{failed++}
 }
 if !all&&success==0{fail(200,fmt.Sprintf("Устройства типа %q не найдены",category));return}
 if _,e=tx.ExecContext(ctx,"UPDATE signals SET totalCount=(SELECT COALESCE(SUM(count),0) FROM device_signals WHERE signalId=signals.id),updatedAt=? WHERE totalCount<>(SELECT COALESCE(SUM(count),0) FROM device_signals WHERE signalId=signals.id)",stamp);e!=nil{fail(500,"Ошибка при назначении сигналов");return}
 if tx.Commit()!=nil{fail(500,"Ошибка при назначении сигналов");return}
 msg:=fmt.Sprintf("Успешно назначено %d сигналов устройствам типа %q",total,category)
 if all{msg=fmt.Sprintf("Назначение сигналов завершено. Успешно: %d типов, неудачно: %d типов. Всего назначено %d сигналов.",success,failed,total)}
 writeJSON(w,200,map[string]any{"success":true,"message":msg,"count":total})
}

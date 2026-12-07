package api

import (
 "context"
 "database/sql"
 "fmt"
 "net/http"
 "strconv"
 "strings"

 "github.com/Nestert/AsuOpt/backend-go/internal/auth"
)

func(s Server) signalRows(ctx context.Context,where string,args ...any)([]map[string]any,error){
 rows,e:=s.DB.QueryContext(ctx,"SELECT id,name,type,description,totalCount,category,connectionType,voltage,CAST(createdAt AS TEXT),CAST(updatedAt AS TEXT) FROM signals WHERE "+where,args...)
 if e!=nil{return nil,e};defer rows.Close()
 out:=[]map[string]any{}
 for rows.Next(){
  var id,count int;var name,kind string;var description,category,connection,voltage,created,updated sql.NullString
  if e=rows.Scan(&id,&name,&kind,&description,&count,&category,&connection,&voltage,&created,&updated);e!=nil{return nil,e}
  out=append(out,map[string]any{"id":id,"name":name,"type":kind,"description":strOrNull(description),"totalCount":count,"category":strOrNull(category),"connectionType":strOrNull(connection),"voltage":strOrNull(voltage),"createdAt":isoTime(created),"updatedAt":isoTime(updated)})
 }
 return out,rows.Err()
}
func(s Server) listSignals(w http.ResponseWriter,r *http.Request,_ auth.User){
 q:=r.URL.Query();project,e:=idValue(q.Get("projectId"),0,1_000_000_000);limit,le:=idValue(q.Get("limit"),100,1000)
 offset:=0;var oe error;if q.Has("offset")&&strings.TrimSpace(q.Get("offset"))!=""{offset,oe=strconv.Atoi(q.Get("offset"))}
 kind,term,filter:=q.Get("type"),strings.TrimSpace(q.Get("q")),q.Get("filterByProject")
 sortField:=q.Get("sort");if !q.Has("sort"){sortField="type"}
 order:=q.Get("order");if !q.Has("order"){order="ASC"}
 invalid:=e!=nil||le!=nil||oe!=nil||offset<0||len([]rune(term))>255||(q.Has("q")&&term=="")||(q.Has("projectId")&&project==0)||(q.Has("limit")&&q.Get("limit")=="")
 for _,key:=range []string{"projectId","filterByProject","limit","offset","sort","order","q","type"}{if len(q[key])>1{invalid=true}}
 if q.Has("type")&&kind!="AI"&&kind!="AO"&&kind!="DI"&&kind!="DO"{invalid=true}
 if q.Has("filterByProject")&&filter!="true"&&filter!="false"{invalid=true}
 if order!="ASC"&&order!="DESC"&&order!="asc"&&order!="desc"{invalid=true}
 switch sortField{case "type","name","createdAt","updatedAt","totalCount":default:invalid=true}
 if invalid{writeError(w,bad("VALIDATION_ERROR","Некорректные параметры запроса"));return}
 clauses:=[]string{"1=1"};args:=[]any{}
 if kind!=""{clauses=append(clauses,"type=?");args=append(args,kind)}
 if term!=""{clauses=append(clauses,"(name LIKE ? OR description LIKE ? OR category LIKE ? OR connectionType LIKE ? OR voltage LIKE ?)");for i:=0;i<5;i++{args=append(args,"%"+term+"%")}}
 if project>0&&filter=="true"{clauses=append(clauses,"id IN (SELECT ds.signalId FROM device_signals ds JOIN device_references dr ON dr.id=ds.deviceId WHERE dr.project_id=?)");args=append(args,project)}
 where:=strings.Join(clauses," AND ")
 query:=where+" ORDER BY "+sortField+" "+strings.ToUpper(order)+",name ASC"
 paged:=q.Has("limit")||q.Has("offset")
 if paged{query+=" LIMIT ? OFFSET ?"}
 listArgs:=append([]any{},args...);if paged{listArgs=append(listArgs,limit,offset)}
 out,err:=s.signalRows(r.Context(),query,listArgs...);if err!=nil{writeJSON(w,500,map[string]string{"error":"Ошибка при получении сигналов"});return}
 if !paged{writeJSON(w,200,out);return}
 var total int
 if err=s.DB.QueryRowContext(r.Context(),fmt.Sprintf("SELECT COUNT(*) FROM signals WHERE %s",where),args...).Scan(&total);err!=nil{writeJSON(w,500,map[string]string{"error":"Ошибка при получении сигналов"});return}
 writeJSON(w,200,map[string]any{"items":out,"total":total,"limit":limit,"offset":offset})
}
func(s Server) signalsByType(w http.ResponseWriter,r *http.Request,_ auth.User){
 out,e:=s.signalRows(r.Context(),"type=? ORDER BY name ASC",r.PathValue("type"));if e!=nil{writeJSON(w,500,map[string]string{"error":"Ошибка при получении сигналов по типу"});return};writeJSON(w,200,out)
}

func(s Server) signalSummary(w http.ResponseWriter,r *http.Request,_ auth.User){
 failure:=func(){writeJSON(w,500,map[string]string{"error":"Ошибка при получении сводки по сигналам"})}
 query:="SELECT type,SUM(totalCount) FROM signals GROUP BY type ORDER BY type ASC"
 args:=[]any{}
 if project:=r.URL.Query().Get("projectId");project!=""{
  id,e:=strconv.Atoi(strings.TrimSpace(project));if e!=nil{failure();return}
  query="SELECT s.type,SUM(ds.count) FROM signals s JOIN device_signals ds ON ds.signalId=s.id JOIN device_references dr ON dr.id=ds.deviceId WHERE dr.project_id=? GROUP BY s.type ORDER BY s.type ASC"
  args=append(args,id)
 }
 rows,e:=s.DB.QueryContext(r.Context(),query,args...);if e!=nil{failure();return};defer rows.Close()
 out:=[]map[string]any{}
 for rows.Next(){var kind string;var count int64;if e=rows.Scan(&kind,&count);e!=nil{failure();return};out=append(out,map[string]any{"type":kind,"totalCount":count})}
 if rows.Err()!=nil{failure();return}
 writeJSON(w,200,out)
}

func(s Server) deviceSignals(w http.ResponseWriter,r *http.Request,_ auth.User){
 failure:=func(){writeJSON(w,500,map[string]string{"error":"Ошибка при получении сигналов устройства"})}
 id,e:=strconv.Atoi(r.PathValue("deviceId"))
 if e!=nil{writeJSON(w,404,map[string]string{"error":"Устройство не найдено"});return}
 var exists int
 if e=s.DB.QueryRowContext(r.Context(),"SELECT EXISTS(SELECT 1 FROM devices WHERE id=? UNION ALL SELECT 1 FROM device_references WHERE id=?)",id,id).Scan(&exists);e!=nil{failure();return}
 if exists==0{writeJSON(w,404,map[string]string{"error":"Устройство не найдено"});return}
 rows,e:=s.DB.QueryContext(r.Context(),"SELECT ds.id,ds.deviceId,ds.signalId,ds.count,CAST(ds.createdAt AS TEXT),CAST(ds.updatedAt AS TEXT),s.id,s.name,s.type,s.description,s.totalCount,s.category,s.connectionType,s.voltage,CAST(s.createdAt AS TEXT),CAST(s.updatedAt AS TEXT) FROM device_signals ds LEFT JOIN signals s ON s.id=ds.signalId WHERE ds.deviceId=? ORDER BY ds.id",id)
 if e!=nil{failure();return};defer rows.Close()
 out:=[]map[string]any{}
 for rows.Next(){
  var rowID,deviceID,signalID,count int;var created,updated sql.NullString
  var sid,total sql.NullInt64;var name,kind,description,category,connection,voltage,sc,su sql.NullString
  if e=rows.Scan(&rowID,&deviceID,&signalID,&count,&created,&updated,&sid,&name,&kind,&description,&total,&category,&connection,&voltage,&sc,&su);e!=nil{failure();return}
  var signal any
  if sid.Valid{signal=map[string]any{"id":sid.Int64,"name":strOrNull(name),"type":strOrNull(kind),"description":strOrNull(description),"totalCount":total.Int64,"category":strOrNull(category),"connectionType":strOrNull(connection),"voltage":strOrNull(voltage),"createdAt":isoTime(sc),"updatedAt":isoTime(su)}}
  out=append(out,map[string]any{"id":rowID,"deviceId":deviceID,"signalId":signalID,"count":count,"createdAt":isoTime(created),"updatedAt":isoTime(updated),"signal":signal})
 }
 if rows.Err()!=nil{failure();return}
 writeJSON(w,200,out)
}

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

package api

import (
 "net/http"
 "strconv"
 "strings"

 "github.com/Nestert/AsuOpt/backend-go/internal/auth"
)

// Only marked synthetic databases are eligible. A normalized designation is
// scoped to one project; never silently discard a second populated card.
func(s Server) deduplicateReferences(w http.ResponseWriter,r *http.Request,u auth.User){
 if u.Role!="admin"{writeError(w,&requestError{403,"FORBIDDEN","Требуются права администратора"});return}
 if !s.allowWrite(w){return}
 ctx:=r.Context();tx,e:=s.DB.BeginTx(ctx,nil);if e!=nil{writeError(w,internal());return};defer tx.Rollback()
 q:="SELECT d.id,d.project_id,d.posDesignation,d.deviceType,COALESCE(d.description,''),COALESCE(d.parentSystem,''),COALESCE(d.systemCode,''),COALESCE(d.plcType,''),COALESCE(d.exVersion,''),EXISTS(SELECT 1 FROM kips k WHERE k.deviceReferenceId=d.id) OR EXISTS(SELECT 1 FROM zras z WHERE z.deviceReferenceId=d.id) FROM device_references d"
 args:=[]any{}
 if raw:=r.URL.Query().Get("projectId");raw!=""{p,e:=strconv.ParseInt(raw,10,64);if e!=nil||p<=0{projectValidation(w);return};q+=" WHERE d.project_id=?";args=append(args,p)}
 q+=" ORDER BY d.id"
 rows,e:=tx.QueryContext(ctx,q,args...);if e!=nil{writeError(w,internal());return}
 type card struct{id int64; fields [6]string; linked bool}
 type key struct{project int64; designation string}
 groups:=map[key][]card{}
 for rows.Next(){
  var c card;var k key
  if e=rows.Scan(&c.id,&k.project,&k.designation,&c.fields[0],&c.fields[1],&c.fields[2],&c.fields[3],&c.fields[4],&c.fields[5],&c.linked);e!=nil{rows.Close();writeError(w,internal());return}
  k.designation=strings.ToLower(strings.TrimSpace(k.designation));if k.designation!=""{groups[k]=append(groups[k],c)}
 }
 e=rows.Err();rows.Close();if e!=nil{writeError(w,internal());return}
 ids:=[]int64{}
 for _,g:=range groups{
  if len(g)<2{continue}
  keep:=g[0]
  for _,c:=range g[1:]{if c.linked&&!keep.linked{keep=c}}
  for _,c:=range g{
   if c.id==keep.id{continue}
   conflict:=c.linked||c.fields[0]!=keep.fields[0]
   for i:=1;i<len(c.fields);i++{if c.fields[i]!=""&&c.fields[i]!=keep.fields[i]{conflict=true}}
   if conflict{writeJSON(w,409,map[string]string{"message":"Дубликаты содержат разные данные; требуется ручная проверка"});return}
   ids=append(ids,c.id)
  }
 }
 if len(ids)==0{writeJSON(w,200,map[string]any{"message":"Дубликаты не найдены","count":0});return}
 for _,id:=range ids{
  if _,e=tx.ExecContext(ctx,"DELETE FROM device_references WHERE id=?",id);e!=nil{writeError(w,internal());return}
 }
 if e=tx.Commit();e!=nil{writeError(w,internal());return}
 writeJSON(w,200,map[string]any{"message":"Дубликаты успешно удалены","count":len(ids)})
}

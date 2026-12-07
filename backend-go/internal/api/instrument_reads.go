package api

import (
 "database/sql"
 "net/http"
 "strings"

 "github.com/Nestert/AsuOpt/backend-go/internal/auth"
)

// Both catalogs use the parent reference's project, not a nonexistent projectId
// column on the instrument table. Only fixed model projections are used.
func(s Server) instrumentRead(w http.ResponseWriter,r *http.Request,table,label string,fields []string,detail bool){
 where:="1=1";args:=[]any{}
 if detail{
  id,e:=routeID(r,"id");if e!=nil{writeJSON(w,404,map[string]string{"message":label+" не найден"});return}
  where="id=?";args=append(args,id)
 }else if r.URL.Query().Has("projectId"){
  p,e:=idValue(r.URL.Query().Get("projectId"),0,1_000_000_000)
  if e!=nil||p==0{projectValidation(w);return}
  where="deviceReferenceId IN (SELECT id FROM device_references WHERE project_id=?)";args=append(args,p)
 }
 cols:=append([]string{},fields...);cols[len(cols)-2]="CAST(createdAt AS TEXT)";cols[len(cols)-1]="CAST(updatedAt AS TEXT)"
 rows,e:=s.DB.QueryContext(r.Context(),"SELECT "+strings.Join(cols,",")+" FROM "+table+" WHERE "+where+" ORDER BY id",args...)
 if e!=nil{writeError(w,internal());return}
 out:=[]map[string]any{}
 for rows.Next(){
  values:=make([]any,len(fields));ptr:=make([]any,len(fields))
  for i:=range ptr{ptr[i]=&values[i]}
  if e=rows.Scan(ptr...);e!=nil{rows.Close();writeError(w,internal());return}
  m:=map[string]any{}
  for i,k:=range fields{v:=values[i];if i>=len(fields)-2{str,ok:=v.(string);v=isoTime(sql.NullString{String:str,Valid:ok})};m[k]=v}
  out=append(out,m)
 }
 e=rows.Err();rows.Close();if e!=nil{writeError(w,internal());return}
 if detail&&len(out)==0{writeJSON(w,404,map[string]string{"message":label+" не найден"});return}
 // Batch load associated references, avoiding one query per instrument.
 refs:=map[int64]map[string]any{}
 ids:=[]any{};seen:=map[int64]bool{}
 for _,m:=range out{if id,ok:=m["deviceReferenceId"].(int64);ok&&!seen[id]{seen[id]=true;ids=append(ids,id)}}
 for start:=0;start<len(ids);start+=500{
  end:=start+500;if end>len(ids){end=len(ids)}
  batch,e:=s.referenceRows(r.Context(),"id IN ("+placeholders(end-start)+")",ids[start:end]...)
  if e!=nil{writeError(w,internal());return}
  for _,ref:=range batch{refs[int64(ref.id)]=ref.value()}
 }
 for _,m:=range out{var ref any;if id,ok:=m["deviceReferenceId"].(int64);ok&&refs[id]!=nil{ref=refs[id]};m["deviceReference"]=ref}
 if detail{writeJSON(w,200,out[0]);return};writeJSON(w,200,out)
}
func(s Server) listKip(w http.ResponseWriter,r *http.Request,_ auth.User){s.instrumentRead(w,r,"kips","КИП",kipFields,false)}
func(s Server) getKip(w http.ResponseWriter,r *http.Request,_ auth.User){s.instrumentRead(w,r,"kips","КИП",kipFields,true)}
func(s Server) listZra(w http.ResponseWriter,r *http.Request,_ auth.User){s.instrumentRead(w,r,"zras","ЗРА",zraFields,false)}
func(s Server) getZra(w http.ResponseWriter,r *http.Request,_ auth.User){s.instrumentRead(w,r,"zras","ЗРА",zraFields,true)}

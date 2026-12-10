package api

import (
 "database/sql"
 "encoding/json"
 "net/http"
 "strings"
 "strconv"

 "github.com/Nestert/AsuOpt/backend-go/internal/auth"
)

// Batch edits remain admin-only and confined to the marked synthetic database.
// Only modeled descriptive fields are persisted; identity and project are immutable.
func(s Server) batchReference(w http.ResponseWriter,r *http.Request,u auth.User){
 if u.Role!="admin"{writeError(w,&requestError{403,"FORBIDDEN","Требуются права администратора"});return}
 if !s.allowWrite(w){return}
 b,ok:=projectObject(w,r);if !ok{return}
 var ids []int64
 if json.Unmarshal(b["ids"],&ids)!=nil||len(ids)==0||len(ids)>500{
  writeJSON(w,400,map[string]string{"message":"Необходимо указать массив ID устройств"});return
 }
 seen:=map[int64]bool{}
 for _,id:=range ids{if id<=0||seen[id]{projectValidation(w);return};seen[id]=true}
 changes:=make([]map[string]any,3)
 for i,key:=range []string{"updates","kipUpdates","zraUpdates"}{
  changes[i]=map[string]any{}
  raw,exists:=b[key];if !exists||string(raw)=="null"{continue}
  var obj map[string]json.RawMessage;if json.Unmarshal(raw,&obj)!=nil||obj==nil{projectValidation(w);return}
  if i==0{
   if _,exists:=obj["projectId"];exists{projectValidation(w);return}
   if _,exists:=obj["id"];exists{projectValidation(w);return}
   fields,valid:=referenceFields(obj,false);if !valid{projectValidation(w);return};changes[i]=fields
  }else{
   if _,exists:=obj["id"];exists{projectValidation(w);return}
   if _,exists:=obj["deviceReferenceId"];exists{projectValidation(w);return}
   fields:=kipFields;if i==2{fields=zraFields}
   for _,k:=range fields[2:len(fields)-2]{
    raw,exists:=obj[k];if !exists{continue}
    if string(raw)=="null"{changes[i][k]=nil;continue}
    if k=="controlPoints"||k=="fittingsCount"{var n int64;if json.Unmarshal(raw,&n)!=nil||n<0{projectValidation(w);return};changes[i][k]=n
    }else{var v string;if json.Unmarshal(raw,&v)!=nil||len(v)>65536{projectValidation(w);return};changes[i][k]=v}
   }
  }
 }
 ctx:=r.Context();tx,e:=s.DB.BeginTx(ctx,nil);if e!=nil{writeError(w,internal());return};defer tx.Rollback()
 // Reject missing or mixed-project selections before updating anything.
 var project int64
 for i,id:=range ids{
  var p int64;e=tx.QueryRowContext(ctx,"SELECT project_id FROM device_references WHERE id=?",id).Scan(&p)
  if e==sql.ErrNoRows{projectValidation(w);return};if e!=nil{writeError(w,internal());return}
  if i==0{project=p}else if project!=p{projectValidation(w);return}
 }
 for i,table:=range []string{"device_references","kips","zras"}{
  fields:=changes[i];if len(fields)==0{continue};fields["updatedAt"]=nowSQL()
  keys,args:=sortedFields(fields);for j:=range keys{keys[j]+="=?"}
  col:="id";if i>0{col="deviceReferenceId"}
  for _,id:=range ids{if _,e=tx.ExecContext(ctx,"UPDATE "+table+" SET "+strings.Join(keys,",")+" WHERE "+col+"=?",append(args,id)...);e!=nil{writeError(w,internal());return}}
 }
 if e=tx.Commit();e!=nil{writeError(w,internal());return}
 writeJSON(w,200,map[string]any{"success":true,"updatedCount":len(ids),"message":"Обновлено "+strconv.Itoa(len(ids))+" устройств"})
}

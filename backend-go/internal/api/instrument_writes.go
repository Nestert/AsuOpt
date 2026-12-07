package api

import (
 "database/sql"
 "encoding/json"
 "net/http"
 "strings"

 "github.com/Nestert/AsuOpt/backend-go/internal/auth"
)

// Instrument edits are data-only and confined to a marked synthetic fixture.
// Identity and parent reference association cannot be changed via a field edit.
func(s Server) updateInstrument(w http.ResponseWriter,r *http.Request,table,label,key string,fields []string){
 if !s.allowWrite(w){return}
 id,e:=routeID(r,"id")
 notFound:=func(){writeJSON(w,404,map[string]string{"message":label+" не найден"})}
 if e!=nil{notFound();return}
 b,ok:=projectObject(w,r);if !ok{return}
 changes:=map[string]any{}
 for _,k:=range fields[2:len(fields)-2]{
  raw,exists:=b[k];if !exists{continue}
  if string(raw)=="null"{changes[k]=nil;continue}
  if k=="controlPoints"||k=="fittingsCount"{
   var n int;if json.Unmarshal(raw,&n)!=nil||n<0{projectValidation(w);return};changes[k]=int64(n)
  }else{var v string;if json.Unmarshal(raw,&v)!=nil||len(v)>65536{projectValidation(w);return};changes[k]=v}
 }
 tx,e:=s.DB.BeginTx(r.Context(),nil);if e!=nil{writeError(w,internal());return};defer tx.Rollback()
 cols:=append([]string{},fields...);cols[len(cols)-2]="CAST(createdAt AS TEXT)";cols[len(cols)-1]="CAST(updatedAt AS TEXT)"
 read:=func()(map[string]any,error){
  vals:=make([]any,len(fields));ptr:=make([]any,len(fields));for i:=range ptr{ptr[i]=&vals[i]}
  if e:=tx.QueryRowContext(r.Context(),"SELECT "+strings.Join(cols,",")+" FROM "+table+" WHERE id=?",id).Scan(ptr...);e!=nil{return nil,e}
  result:=map[string]any{}
  for i,k:=range fields{v:=vals[i];if i>=len(fields)-2{str,ok:=v.(string);v=isoTime(sql.NullString{String:str,Valid:ok})};result[k]=v};return result,nil
 }
 old,e:=read();if e==sql.ErrNoRows{notFound();return};if e!=nil{writeError(w,internal());return}
 for k,v:=range changes{if old[k]==v{delete(changes,k)}}
 if len(changes)>0{
  changes["updatedAt"]=nowSQL()
  keys,args:=sortedFields(changes);for i:=range keys{keys[i]+="=?"};args=append(args,id)
  if _,e=tx.ExecContext(r.Context(),"UPDATE "+table+" SET "+strings.Join(keys,",")+" WHERE id=?",args...);e!=nil{writeError(w,internal());return}
 }
 result,e:=read();if e!=nil{writeError(w,internal());return}
 if e=tx.Commit();e!=nil{writeError(w,internal());return}
 writeJSON(w,200,map[string]any{"message":"Данные "+label+" успешно обновлены",key:result})
}
func(s Server) updateKip(w http.ResponseWriter,r *http.Request,_ auth.User){s.updateInstrument(w,r,"kips","КИП","kip",kipFields)}
func(s Server) updateZra(w http.ResponseWriter,r *http.Request,_ auth.User){s.updateInstrument(w,r,"zras","ЗРА","zra",zraFields)}

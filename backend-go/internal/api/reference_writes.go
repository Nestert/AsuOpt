package api

import (
 "database/sql"
 "encoding/json"
 "net/http"
 "sort"
 "strings"

 "github.com/Nestert/AsuOpt/backend-go/internal/auth"
)

func referenceFields(b map[string]json.RawMessage,create bool)(map[string]any,bool){
 out:=map[string]any{}
 for _,key:=range []string{"posDesignation","deviceType","description","parentSystem","systemCode","plcType","exVersion"}{
  raw,present:=b[key];required:=key=="posDesignation"||key=="deviceType"
  if !present{if !create{continue};if required{return nil,false};out[key]=nil;continue}
  if string(raw)=="null"&&!required{out[key]=nil;continue}
  var v string;if json.Unmarshal(raw,&v)!=nil||required&&strings.TrimSpace(v)==""||len(v)>65536{return nil,false};out[key]=v
 }
 if raw,present:=b["projectId"];present||create{p:=1;if present&&(json.Unmarshal(raw,&p)!=nil||p<=0){return nil,false};out["project_id"]=p}
 return out,true
}
func relatedFields(raw json.RawMessage,fields []string)(map[string]any,bool){
 var b map[string]json.RawMessage;if json.Unmarshal(raw,&b)!=nil||b==nil{return nil,false};out:=map[string]any{}
 for _,key:=range fields[2:len(fields)-2]{
  v,present:=b[key];if !present||string(v)=="null"{continue}
  if key=="controlPoints"||key=="fittingsCount"{var n int;if json.Unmarshal(v,&n)!=nil||n<0{return nil,false};out[key]=n}else{var str string;if json.Unmarshal(v,&str)!=nil||len(str)>65536{return nil,false};out[key]=str}
 }
 return out,true
}
func sortedFields(fields map[string]any)([]string,[]any){keys:=make([]string,0,len(fields));for key:=range fields{keys=append(keys,key)};sort.Strings(keys);args:=make([]any,0,len(keys));for _,key:=range keys{args=append(args,fields[key])};return keys,args}
func insertReferenceFields(tx *sql.Tx,r *http.Request,table string,fields map[string]any)(int64,error){
 keys,args:=sortedFields(fields);res,e:=tx.ExecContext(r.Context(),"INSERT INTO "+table+"("+strings.Join(keys,",")+") VALUES("+placeholders(len(keys))+")",args...);if e!=nil{return 0,e};return res.LastInsertId()
}
func(s Server) createReference(w http.ResponseWriter,r *http.Request,_ auth.User){
 if !s.allowWrite(w){return};b,ok:=projectObject(w,r);if !ok{return}
 var ref map[string]json.RawMessage;if json.Unmarshal(b["reference"],&ref)!=nil{projectValidation(w);return}
 fields,ok:=referenceFields(ref,true);if !ok{projectValidation(w);return}
 var kind string;if json.Unmarshal(b["dataType"],&kind)!=nil||(kind!="kip"&&kind!="zra"&&kind!="unknown"){projectValidation(w);return}
 var linked map[string]any;table:=""
 if kind=="kip"&&len(b["kip"])>0&&string(b["kip"])!="null"{linked,ok=relatedFields(b["kip"],kipFields);table="kips"}else if kind=="zra"&&len(b["zra"])>0&&string(b["zra"])!="null"{linked,ok=relatedFields(b["zra"],zraFields);table="zras"}
 if !ok{projectValidation(w);return}
 tx,e:=s.DB.BeginTx(r.Context(),nil);if e!=nil{writeError(w,internal());return};defer tx.Rollback()
 stamp:=nowSQL();fields["createdAt"]=stamp;fields["updatedAt"]=stamp
 id,e:=insertReferenceFields(tx,r,"device_references",fields);if e!=nil{writeError(w,internal());return}
 if table!=""{linked["deviceReferenceId"]=id;linked["createdAt"]=stamp;linked["updatedAt"]=stamp;if _,e=insertReferenceFields(tx,r,table,linked);e!=nil{writeError(w,internal());return}}
 if e=tx.Commit();e!=nil{writeError(w,internal());return}
 refs,e:=s.referenceRows(r.Context(),"id=?",id);if e!=nil||len(refs)!=1{writeError(w,internal());return}
 out,e:=s.referenceDetails(r.Context(),refs,"detail");if e!=nil{writeError(w,internal());return};out[0]["dataType"]=kind
 // Sequelize create returns only supplied optional reference attributes; later GET returns nulls.
 resultRef:=out[0]["reference"].(map[string]any);for _,key:=range []string{"description","parentSystem","systemCode","plcType","exVersion"}{if _,present:=ref[key];!present{delete(resultRef,key)}}
 writeJSON(w,201,out[0])
}
func(s Server) updateReference(w http.ResponseWriter,r *http.Request,_ auth.User){
 if !s.allowWrite(w){return};id,e:=routeID(r,"id");if e!=nil{writeJSON(w,404,map[string]string{"message":"Устройство не найдено"});return}
 b,ok:=projectObject(w,r);if !ok{return};fields,ok:=referenceFields(b,false);if !ok{projectValidation(w);return}
 refs,e:=s.referenceRows(r.Context(),"id=?",id);if e!=nil{writeError(w,internal());return};if len(refs)==0{writeJSON(w,404,map[string]string{"message":"Устройство не найдено"});return}
 old:=refs[0].value()
 for k,v:=range fields{key:=k;if k=="project_id"{key="projectId"};if old[key]==v{delete(fields,k)}}
 if len(fields)>0{fields["updatedAt"]=nowSQL();keys,args:=sortedFields(fields);for i:=range keys{keys[i]+="=?"};args=append(args,id);if _,e=s.DB.ExecContext(r.Context(),"UPDATE device_references SET "+strings.Join(keys,",")+" WHERE id=?",args...);e!=nil{writeError(w,internal());return}}
 refs,e=s.referenceRows(r.Context(),"id=?",id);if e!=nil||len(refs)!=1{writeError(w,internal());return}
 writeJSON(w,200,map[string]any{"message":"Данные устройства успешно обновлены","device":refs[0].value()})
}

// The current schema links reference records only to kips and zras.
func(s Server) deleteReference(w http.ResponseWriter,r *http.Request,_ auth.User){
 if !s.allowWrite(w){return}
 notFound:=func(){writeJSON(w,404,map[string]string{"message":"Устройство не найдено"})}
 id,e:=routeID(r,"id");if e!=nil{notFound();return}
 tx,e:=s.DB.BeginTx(r.Context(),nil);if e!=nil{writeError(w,internal());return};defer tx.Rollback()
 var exists int
 e=tx.QueryRowContext(r.Context(),"SELECT 1 FROM device_references WHERE id=?",id).Scan(&exists)
 if e==sql.ErrNoRows{notFound();return};if e!=nil{writeError(w,internal());return}
 for _,q:=range []string{"DELETE FROM kips WHERE deviceReferenceId=?","DELETE FROM zras WHERE deviceReferenceId=?","DELETE FROM device_references WHERE id=?"}{
  if _,e=tx.ExecContext(r.Context(),q,id);e!=nil{writeError(w,internal());return}
 }
 if e=tx.Commit();e!=nil{writeError(w,internal());return}
 writeJSON(w,200,map[string]string{"message":"Устройство и связанные данные успешно удалены","id":r.PathValue("id")})
}

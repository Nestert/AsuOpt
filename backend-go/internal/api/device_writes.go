package api

import (
 "database/sql"
 "encoding/json"
 "errors"
 "net/http"
 "strings"

 "github.com/Nestert/AsuOpt/backend-go/internal/auth"
)

func deviceParent(raw json.RawMessage)(any,bool){
 if len(raw)==0||string(raw)=="null"{return nil,true}
 var n int;if json.Unmarshal(raw,&n)!=nil||n<=0{return nil,false};return n,true
}
func deviceFields(b map[string]json.RawMessage,create bool)(map[string]any,bool){
 out:=map[string]any{}
 for _,key:=range []string{"systemCode","equipmentCode","deviceDesignation","deviceType","lineNumber","cabinetName"}{
  raw,present:=b[key];optional:=key=="lineNumber"||key=="cabinetName"
  if !present{if !create{continue};if optional{out[key]="";continue};return nil,false}
  min:=1;if optional{min=0};v,ok:=projectString(raw,min,255,true);if !ok{return nil,false};out[key]=v
 }
 if raw,present:=b["description"];present||create{v,ok:=nullableDescription(raw);if !ok{return nil,false};out["description"]=v}
 if raw,present:=b["parentId"];present||create{v,ok:=deviceParent(raw);if !ok{return nil,false};out["parentId"]=v}
 if create{var p int;if json.Unmarshal(b["projectId"],&p)!=nil||p<=0{return nil,false};out["project_id"]=p}
 return out,true
}
func(s Server) loadDevice(r *http.Request,id int64)(deviceRow,error){
 var d deviceRow;e:=d.scan(s.DB.QueryRowContext(r.Context(),"SELECT "+deviceColumns+" FROM devices WHERE id=?",id));return d,e
}
func(s Server) createDevice(w http.ResponseWriter,r *http.Request,_ auth.User){
 if !s.allowWrite(w){return};b,ok:=projectObject(w,r);if !ok{return};fields,ok:=deviceFields(b,true);if !ok{projectValidation(w);return}
 stamp:=nowSQL()
 result,e:=s.DB.ExecContext(r.Context(),"INSERT INTO devices(systemCode,equipmentCode,lineNumber,cabinetName,deviceDesignation,deviceType,description,parentId,project_id,createdAt,updatedAt) VALUES(?,?,?,?,?,?,?,?,?,?,?)",fields["systemCode"],fields["equipmentCode"],fields["lineNumber"],fields["cabinetName"],fields["deviceDesignation"],fields["deviceType"],fields["description"],fields["parentId"],fields["project_id"],stamp,stamp)
 if e!=nil{writeError(w,internal());return};id,e:=result.LastInsertId();if e!=nil{writeError(w,internal());return}
 d,e:=s.loadDevice(r,id);if e!=nil{writeError(w,internal());return};writeJSON(w,201,d.value())
}
func(s Server) updateDevice(w http.ResponseWriter,r *http.Request,_ auth.User){
 if !s.allowWrite(w){return};id,e:=routeID(r,"id");if e!=nil{projectValidation(w);return};b,ok:=projectObject(w,r);if !ok{return};fields,ok:=deviceFields(b,false);if !ok{projectValidation(w);return}
 d,e:=s.loadDevice(r,int64(id));if errors.Is(e,sql.ErrNoRows){writeError(w,missing("Устройство не найдено"));return};if e!=nil{writeError(w,internal());return}
 old:=d.value();changes:=[]string{};args:=[]any{}
 for _,key:=range []string{"systemCode","equipmentCode","lineNumber","cabinetName","deviceDesignation","deviceType","description","parentId"}{
  v,present:=fields[key];if !present{continue};if n,ok:=v.(int);ok{v=int64(n)};if v==old[key]{continue};changes=append(changes,key+"=?");args=append(args,v)
 }
 if len(changes)>0{changes=append(changes,"updatedAt=?");args=append(args,nowSQL(),id);if _,e=s.DB.ExecContext(r.Context(),"UPDATE devices SET "+strings.Join(changes,",")+" WHERE id=?",args...);e!=nil{writeError(w,internal());return}}
 d,e=s.loadDevice(r,int64(id));if e!=nil{writeError(w,internal());return};writeJSON(w,200,d.value())
}
func(s Server) deleteDevice(w http.ResponseWriter,r *http.Request,_ auth.User){
 if !s.allowWrite(w){return};id,e:=routeID(r,"id");if e!=nil{writeError(w,missing("Устройство не найдено"));return}
 result,e:=s.DB.ExecContext(r.Context(),"DELETE FROM devices WHERE id=?",id);if e!=nil{writeError(w,internal());return}
 n,e:=result.RowsAffected();if e!=nil{writeError(w,internal());return};if n==0{writeError(w,missing("Устройство не найдено"));return}
 writeJSON(w,200,map[string]string{"message":"Устройство успешно удалено"})
}

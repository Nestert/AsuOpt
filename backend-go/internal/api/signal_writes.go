package api

import (
 "encoding/json"
 "net/http"
 "strings"

 "github.com/Nestert/AsuOpt/backend-go/internal/auth"
)

func canonicalSignalType(v string) string {
 v=strings.ToUpper(strings.TrimSpace(v))
 switch v {case "AI","AO","DI","DO":return v;case "SNMP","MODBUS","TCP":return "DI"}
 input:=strings.Contains(v,"INPUT")||strings.Contains(v,"ВХОД")
 if strings.Contains(v,"ANALOG")||strings.Contains(v,"АНАЛОГ"){if input{return "AI"};return "AO"}
 if strings.Contains(v,"DIGITAL")||strings.Contains(v,"ЦИФР"){if input{return "DI"};return "DO"}
 return "DI"
}
func signalWriteError(w http.ResponseWriter,status int,message string){writeJSON(w,status,map[string]string{"error":message})}
func signalFields(b map[string]json.RawMessage)(map[string]any,bool){
 out:=map[string]any{}
 for _,k:=range []string{"name","type","description","category","connectionType","voltage"}{
  raw,has:=b[k];if !has{continue}
  if string(raw)=="null"{out[k]=nil;continue}
  var s string;if json.Unmarshal(raw,&s)!=nil{return nil,false};out[k]=s
 }
 if raw,has:=b["totalCount"];has{var n int;if string(raw)=="null"||json.Unmarshal(raw,&n)!=nil{return nil,false};out["totalCount"]=n}
 return out,true
}
func(s Server) createSignal(w http.ResponseWriter,r *http.Request,_ auth.User){
 if !s.allowWrite(w){return}
 fail:=func(){signalWriteError(w,500,"Ошибка при создании сигнала")}
 b,ok:=projectObject(w,r);if !ok{return}
 f,ok:=signalFields(b);if !ok{fail();return}
 name,nok:=f["name"].(string);kind,kok:=f["type"].(string);if !nok||!kok{fail();return};kind=canonicalSignalType(kind)
 var exists int
 if e:=s.DB.QueryRowContext(r.Context(),"SELECT COUNT(*) FROM signals WHERE name=? AND type=?",name,kind).Scan(&exists);e!=nil{fail();return}
 if exists>0{signalWriteError(w,400,"Сигнал с таким именем и типом уже существует");return}
 desc,_:=f["description"].(string);count,_:=f["totalCount"].(int);stamp:=nowSQL()
 result,e:=s.DB.ExecContext(r.Context(),"INSERT INTO signals(name,type,description,totalCount,category,connectionType,voltage,createdAt,updatedAt) VALUES(?,?,?,?,?,?,?,?,?)",name,kind,desc,count,f["category"],f["connectionType"],f["voltage"],stamp,stamp)
 if e!=nil{fail();return};id,e:=result.LastInsertId();if e!=nil{fail();return}
 rows,e:=s.signalRows(r.Context(),"id=?",id);if e!=nil||len(rows)!=1{fail();return}
 for _,k:=range []string{"category","connectionType","voltage"}{if _,has:=f[k];!has{delete(rows[0],k)}}
 writeJSON(w,201,rows[0])
}
func(s Server) updateSignal(w http.ResponseWriter,r *http.Request,_ auth.User){
 if !s.allowWrite(w){return}
 fail:=func(){signalWriteError(w,500,"Ошибка при обновлении сигнала")}
 b,ok:=projectObject(w,r);if !ok{return};f,ok:=signalFields(b);if !ok{fail();return}
 if t,ok:=f["type"].(string);ok&&t!=""&&t!="AI"&&t!="AO"&&t!="DI"&&t!="DO"{signalWriteError(w,400,"Недопустимый тип сигнала. Разрешены только AI, AO, DI, DO");return}
 id,e:=routeID(r,"id");if e!=nil{signalWriteError(w,404,"Сигнал не найден");return}
 rows,e:=s.signalRows(r.Context(),"id=?",id);if e!=nil{fail();return};if len(rows)==0{signalWriteError(w,404,"Сигнал не найден");return}
 old:=rows[0];name,kind:=old["name"],old["type"]
 if v,ok:=f["name"].(string);ok&&v!=""{name=v}else{delete(f,"name")}
 if v,ok:=f["type"].(string);ok&&v!=""{kind=v}else{delete(f,"type")}
 if name!=old["name"]||kind!=old["type"]{var n int;if e=s.DB.QueryRowContext(r.Context(),"SELECT COUNT(*) FROM signals WHERE name=? AND type=? AND id<>?",name,kind,id).Scan(&n);e!=nil{fail();return};if n>0{signalWriteError(w,400,"Сигнал с таким именем и типом уже существует");return}}
 changes:=[]string{};args:=[]any{}
 for _,k:=range []string{"name","type","description","totalCount","category","connectionType","voltage"}{v,has:=f[k];if has&&v!=old[k]{changes=append(changes,k+"=?");args=append(args,v)}}
 if len(changes)>0{changes=append(changes,"updatedAt=?");args=append(args,nowSQL(),id);if _,e=s.DB.ExecContext(r.Context(),"UPDATE signals SET "+strings.Join(changes,",")+" WHERE id=?",args...);e!=nil{fail();return}}
 rows,e=s.signalRows(r.Context(),"id=?",id);if e!=nil||len(rows)!=1{fail();return};writeJSON(w,200,rows[0])
}

package api

import (
 "database/sql"
 "errors"
 "net/http"

 "github.com/Nestert/AsuOpt/backend-go/internal/auth"
)

func(s Server) deviceTree(w http.ResponseWriter,r *http.Request,_ auth.User){s.deviceHierarchy(w,r,nil)}
func(s Server) deviceChildren(w http.ResponseWriter,r *http.Request,_ auth.User){
 id,e:=routeID(r,"parentId");if e!=nil{writeJSON(w,200,[]any{});return}
 p:=int64(id);s.deviceHierarchy(w,r,&p)
}
func(s Server) deviceHierarchy(w http.ResponseWriter,r *http.Request,parent *int64){
 q:=r.URL.Query();projectID,e:=idValue(q.Get("projectId"),0,1_000_000_000)
 if e!=nil{writeError(w,bad("BAD_REQUEST","Некорректный проект"));return}
 where:="parentId IS NULL";args:=[]any{}
 if parent!=nil{where="parentId=?";args=append(args,*parent)}
 if projectID!=0{where+=" AND project_id=?";args=append(args,projectID)}
 roots,e:=s.deviceRows(r.Context(),where,"createdAt ASC,id ASC",args...)
 if e!=nil{writeError(w,internal());return}
 lazy:=q.Get("lazy");if lazy==""||lazy=="true"{writeJSON(w,200,roots);return}
 // Sequelize's nested self-association is bounded at two child levels.
 // Preserve the wire shape without including sensitive creator credentials.
 all,e:=s.deviceRows(r.Context(),"1=1","id ASC");if e!=nil{writeError(w,internal());return}
 byID:=map[int]map[string]any{};byParent:=map[int64][]map[string]any{}
 for _,d:=range all{byID[d["id"].(int)]=d;if p,ok:=d["parentId"].(int64);ok{byParent[p]=append(byParent[p],d)}}
 clone:=func(d map[string]any)map[string]any{c:=map[string]any{};for k,v:=range d{c[k]=v};return c}
 projects:=map[int]map[string]any{}
 projectFor:=func(id int)(map[string]any,error){
  if p,ok:=projects[id];ok{return p,nil}
  var p project;err:=p.scan(s.DB.QueryRowContext(r.Context(),"SELECT "+projectColumns+" FROM projects p WHERE p.id=?",id))
  if errors.Is(err,sql.ErrNoRows){return nil,nil};if err!=nil{return nil,err}
  obj:=p.value();obj["creator"]=nil
  if p.owner.Valid{
   var a account
   err=s.DB.QueryRowContext(r.Context(),"SELECT id,username,email,role,is_active,CAST(created_at AS TEXT),CAST(updated_at AS TEXT) FROM users WHERE id=?",p.owner.Int64).Scan(&a.ID,&a.Username,&a.Email,&a.Role,&a.Active,&a.Created,&a.Updated)
   if err==nil{obj["creator"]=a.value()}else if !errors.Is(err,sql.ErrNoRows){return nil,err}
  }
  projects[id]=obj;return obj,nil
 }
 addProject:=func(d map[string]any)error{p,err:=projectFor(d["projectId"].(int));if err!=nil{return err};d["project"]=p;return nil}
 for _,root:=range roots{
  children:=[]map[string]any{}
  for _,raw:=range byParent[int64(root["id"].(int))]{
   child:=clone(raw);grandchildren:=[]map[string]any{}
   for _,g:=range byParent[int64(child["id"].(int))]{item:=clone(g);if e=addProject(item);e!=nil{writeError(w,internal());return};grandchildren=append(grandchildren,item)}
   child["children"]=grandchildren;child["parent"]=nil
   if p,ok:=child["parentId"].(int64);ok{if rawParent,ok:=byID[int(p)];ok{item:=clone(rawParent);if e=addProject(item);e!=nil{writeError(w,internal());return};child["parent"]=item}}
   if e=addProject(child);e!=nil{writeError(w,internal());return}
   children=append(children,child)
  }
  root["children"]=children
 }
 writeJSON(w,200,roots)
}

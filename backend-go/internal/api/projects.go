package api

import (
 "database/sql"
 "errors"
 "net/http"
 "strconv"
 "strings"

 "github.com/Nestert/AsuOpt/backend-go/internal/auth"
)
type project struct{id int;name,code,status string;description,settings,created,updated sql.NullString;owner sql.NullInt64}
const projectColumns="p.id,p.name,p.description,p.code,p.status,p.created_by,p.settings,CAST(p.created_at AS TEXT),CAST(p.updated_at AS TEXT)"
func(p project)value()map[string]any{return map[string]any{"id":p.id,"name":p.name,"description":strOrNull(p.description),"code":p.code,"status":p.status,"createdBy":intOrNull(p.owner),"settings":strOrNull(p.settings),"createdAt":isoTime(p.created),"updatedAt":isoTime(p.updated)}}
func(p *project)scan(r scanner)error{return r.Scan(&p.id,&p.name,&p.description,&p.code,&p.status,&p.owner,&p.settings,&p.created,&p.updated)}
func projectValidation(w http.ResponseWriter){writeError(w,bad("VALIDATION_ERROR","Некорректные параметры запроса"))}
func projectMissing(w http.ResponseWriter){writeJSON(w,404,map[string]string{"message":"Проект не найден"})}
func(s Server) projects(w http.ResponseWriter,r *http.Request,_ auth.User){
 q:=r.URL.Query();limit,offset:=50,0;pagination:=q.Has("limit")||q.Has("offset");var e error
 if q.Has("limit"){limit,e=strconv.Atoi(q.Get("limit"));if e!=nil||limit<1||limit>500{projectValidation(w);return}}
 if q.Has("offset"){offset,e=strconv.Atoi(q.Get("offset"));if e!=nil||offset<0{projectValidation(w);return}}
 sort:=q.Get("sort");if sort==""{sort="updatedAt"}
 fields:=map[string]string{"updatedAt":"p.updated_at","createdAt":"p.created_at","name":"p.name","code":"p.code","status":"p.status"}
 column,ok:=fields[sort];if !ok{projectValidation(w);return}
 order:=strings.ToUpper(q.Get("order"));if order==""{order="DESC"};if order!="ASC"&&order!="DESC"{projectValidation(w);return}
 where:=" WHERE p.status IN ('active','archived')";args:=[]any{}
 if q.Has("q"){query:=strings.TrimSpace(q.Get("q"));if query==""||len(query)>255{projectValidation(w);return};where+=" AND (p.name LIKE ? OR p.code LIKE ? OR p.description LIKE ?)";for i:=0;i<3;i++{args=append(args,"%"+query+"%")}}
 sqlQuery:="SELECT "+projectColumns+",(SELECT count(*) FROM device_references d WHERE d.project_id=p.id) FROM projects p"+where+" ORDER BY "+column+" "+order
 countArgs:=append([]any{},args...);if pagination{sqlQuery+=" LIMIT ? OFFSET ?";args=append(args,limit,offset)}
 rows,e:=s.DB.QueryContext(r.Context(),sqlQuery,args...);if e!=nil{writeJSON(w,500,map[string]string{"message":"Ошибка сервера"});return}
 result:=[]map[string]any{}
 for rows.Next(){var p project;var count int;e=rows.Scan(&p.id,&p.name,&p.description,&p.code,&p.status,&p.owner,&p.settings,&p.created,&p.updated,&count)
  if e!=nil{rows.Close();writeJSON(w,500,map[string]string{"message":"Ошибка сервера"});return}
  item:=p.value();item["deviceCount"]=count;result=append(result,item)
 };e=rows.Err();rows.Close();if e!=nil{writeJSON(w,500,map[string]string{"message":"Ошибка сервера"});return}
 if pagination{var count int;if e=s.DB.QueryRowContext(r.Context(),"SELECT count(*) FROM projects p"+where,countArgs...).Scan(&count);e!=nil{writeJSON(w,500,map[string]string{"message":"Ошибка сервера"});return}
  writeJSON(w,200,map[string]any{"items":result,"total":count,"limit":limit,"offset":offset});return}
 writeJSON(w,200,result)
}
func(s Server) projectByID(w http.ResponseWriter,r *http.Request)(project,int,bool){
 id,e:=strconv.Atoi(r.PathValue("id"));if e!=nil||id<0{projectValidation(w);return project{},0,false}
 var p project;e=p.scan(s.DB.QueryRowContext(r.Context(),"SELECT "+projectColumns+" FROM projects p WHERE p.id=?",id))
 if errors.Is(e,sql.ErrNoRows){projectMissing(w);return p,0,false};if e!=nil{writeJSON(w,500,map[string]string{"message":"Ошибка сервера"});return p,0,false}
 var n int;if e=s.DB.QueryRowContext(r.Context(),"SELECT count(*) FROM device_references WHERE project_id=?",id).Scan(&n);e!=nil{writeJSON(w,500,map[string]string{"message":"Ошибка сервера"});return p,0,false};return p,n,true
}
func(s Server) projectDetail(w http.ResponseWriter,r *http.Request,_ auth.User){p,n,ok:=s.projectByID(w,r);if !ok{return};item:=p.value();item["deviceCount"]=n;writeJSON(w,200,item)}
func(s Server) projectStats(w http.ResponseWriter,r *http.Request,_ auth.User){p,n,ok:=s.projectByID(w,r);if !ok{return};writeJSON(w,200,map[string]any{"projectId":r.PathValue("id"),"projectName":p.name,"deviceCount":n,"lastUpdated":isoTime(p.updated)})}

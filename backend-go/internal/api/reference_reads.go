package api

import (
 "context"
 "database/sql"
 "net/http"
 "strings"

 "github.com/Nestert/AsuOpt/backend-go/internal/auth"
)

type referenceRow struct {
 id,project int
 designation,kind string
 description,parent,system,plc,ex,created,updated sql.NullString
}
func (d referenceRow) value() map[string]any {
 return map[string]any{"id":d.id,"projectId":d.project,"posDesignation":d.designation,"deviceType":d.kind,"description":strOrNull(d.description),"parentSystem":strOrNull(d.parent),"systemCode":strOrNull(d.system),"plcType":strOrNull(d.plc),"exVersion":strOrNull(d.ex),"createdAt":isoTime(d.created),"updatedAt":isoTime(d.updated)}
}
func(s Server) referenceRows(ctx context.Context,where string,args ...any)([]referenceRow,error){
 rows,e:=s.DB.QueryContext(ctx,"SELECT id,project_id,posDesignation,deviceType,description,parentSystem,systemCode,plcType,exVersion,CAST(createdAt AS TEXT),CAST(updatedAt AS TEXT) FROM device_references WHERE "+where,args...)
 if e!=nil{return nil,e};defer rows.Close()
 out:=[]referenceRow{}
 for rows.Next(){var d referenceRow;if e=rows.Scan(&d.id,&d.project,&d.designation,&d.kind,&d.description,&d.parent,&d.system,&d.plc,&d.ex,&d.created,&d.updated);e!=nil{return nil,e};out=append(out,d)}
 return out,rows.Err()
}
func(s Server) searchReferences(w http.ResponseWriter,r *http.Request,_ auth.User){
 q:=r.URL.Query()["query"];if len(q)!=1||q[0]==""{writeJSON(w,400,map[string]string{"message":"Параметр поиска не указан"});return}
 rows,e:=s.referenceRows(r.Context(),"posDesignation LIKE ? ORDER BY posDesignation ASC LIMIT 50","%"+q[0]+"%")
 if e!=nil{writeError(w,internal());return};out:=[]map[string]any{};for _,d:=range rows{out=append(out,d.value())};writeJSON(w,200,out)
}
type referenceBranch struct {ID string `json:"id"`;Name string `json:"name"`;Children []any `json:"children"`}
func(s Server) referenceTree(w http.ResponseWriter,r *http.Request,_ auth.User){
 q:=r.URL.Query();project,e:=idValue(q.Get("projectId"),0,1_000_000_000);limit,le:=idValue(q.Get("maxNodes"),0,5000)
 term,kind:=strings.TrimSpace(q.Get("q")),strings.TrimSpace(q.Get("deviceType"))
 if e!=nil||le!=nil||len([]rune(term))>255||len([]rune(kind))>255||(q.Has("q")&&term=="")||(q.Has("deviceType")&&kind==""){writeError(w,bad("BAD_REQUEST","Некорректные параметры"));return}
 clauses:=[]string{"1=1"};args:=[]any{}
 if project!=0{clauses=append(clauses,"project_id=?");args=append(args,project)}
 if kind!=""{clauses=append(clauses,"deviceType=?");args=append(args,kind)}
 if term!=""{clauses=append(clauses,"(posDesignation LIKE ? OR description LIKE ? OR deviceType LIKE ? OR systemCode LIKE ? OR parentSystem LIKE ?)");for i:=0;i<5;i++{args=append(args,"%"+term+"%")}}
 where:=strings.Join(clauses," AND ")+" ORDER BY posDesignation ASC"
 if limit!=0{where+=" LIMIT ?";args=append(args,limit)}
 rows,e:=s.referenceRows(r.Context(),where,args...);if e!=nil{writeError(w,internal());return}
 tree:=[]*referenceBranch{};types:=map[string]*referenceBranch{};prefixes:=map[string]map[string]*referenceBranch{}
 for _,d:=range rows{
  t:=types[d.kind];if t==nil{t=&referenceBranch{"type_"+d.kind,d.kind,[]any{}};types[d.kind]=t;prefixes[d.kind]=map[string]*referenceBranch{};tree=append(tree,t)}
  prefix:=strings.SplitN(d.designation,".",2)[0];p:=prefixes[d.kind][prefix];if p==nil{p=&referenceBranch{"prefix_"+prefix,prefix,[]any{}};prefixes[d.kind][prefix]=p;t.Children=append(t.Children,p)}
  p.Children=append(p.Children,map[string]any{"id":d.id,"name":d.designation,"description":strOrNull(d.description),"type":d.kind,"isLeaf":true})
 }
 if limit!=0&&len(rows)==limit{w.Header().Set("X-Items-Limited","true")}
 writeJSON(w,200,tree)
}

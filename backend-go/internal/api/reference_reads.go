package api

import (
 "context"
 "encoding/json"
 "sort"
 "strconv"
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

// Related data is projected from explicit model fields; no generic table exposure.
var kipFields=[]string{"id","deviceReferenceId","section","unitArea","manufacturer","article","measureUnit","scale","note","docLink","responsibilityZone","connectionScheme","power","plc","exVersion","environmentCharacteristics","signalPurpose","controlPoints","completeness","measuringLimits","createdAt","updatedAt"}
var zraFields=[]string{"id","deviceReferenceId","unitArea","designType","valveType","actuatorType","pipePosition","nominalDiameter","pressureRating","pipeMaterial","medium","positionSensor","solenoidType","emergencyPosition","controlPanel","airConsumption","connectionSize","fittingsCount","tubeDiameter","limitSwitchType","positionerType","deviceDescription","category","plc","exVersion","operation","note","createdAt","updatedAt"}
func placeholders(n int)string{return strings.TrimRight(strings.Repeat("?,",n),",")}
func(s Server) relatedReferences(ctx context.Context, table string, fields []string, refs []referenceRow)(map[int]map[string]any,error){
 out:=map[int]map[string]any{}
 cols:=append([]string{},fields...);cols[len(cols)-2]="CAST(createdAt AS TEXT)";cols[len(cols)-1]="CAST(updatedAt AS TEXT)"
 for start:=0;start<len(refs);start+=500{
  end:=start+500;if end>len(refs){end=len(refs)}
  ids:=[]any{};for _,d:=range refs[start:end]{ids=append(ids,d.id)}
  rows,e:=s.DB.QueryContext(ctx,"SELECT "+strings.Join(cols,",")+" FROM "+table+" WHERE deviceReferenceId IN ("+placeholders(len(ids))+") ORDER BY id ASC",ids...);if e!=nil{return nil,e}
  for rows.Next(){
   values:=make([]any,len(fields));ptr:=make([]any,len(fields));for i:=range ptr{ptr[i]=&values[i]}
   if e=rows.Scan(ptr...);e!=nil{rows.Close();return nil,e}
   id:=int(values[1].(int64));if _,exists:=out[id];exists{continue}
   m:=map[string]any{};for i,key:=range fields{value:=values[i];if i>=len(fields)-2{v:=sql.NullString{};if a,ok:=value.(string);ok{v=sql.NullString{String:a,Valid:true}};value=isoTime(v)};m[key]=value};out[id]=m
  }
  e=rows.Err();rows.Close();if e!=nil{return nil,e}
 }
 return out,nil
}
func(s Server) referenceDetails(ctx context.Context,refs []referenceRow,mode string)([]map[string]any,error){
 k,e:=s.relatedReferences(ctx,"kips",kipFields,refs);if e!=nil{return nil,e}
 z,e:=s.relatedReferences(ctx,"zras",zraFields,refs);if e!=nil{return nil,e}
 out:=[]map[string]any{}
 for _,d:=range refs{
  m:=d.value();var kip,zra any;kind:="unknown"
  if v:=z[d.id];v!=nil{zra=v;kind="zra"};if v:=k[d.id];v!=nil{kip=v;kind="kip"}
  if mode!="detail"{m["kip"]=kip;m["zra"]=zra}
  if mode!="list"{m=map[string]any{"reference":m,"kip":kip,"zra":zra,"dataType":kind}}
  out=append(out,m)
 }
 return out,nil
}
func(s Server) referenceDetail(w http.ResponseWriter,r *http.Request,_ auth.User){
 id,e:=routeID(r,"id");if e!=nil{writeJSON(w,404,map[string]string{"message":"Устройство не найдено"});return}
 refs,e:=s.referenceRows(r.Context(),"id=?",id);if e!=nil{writeError(w,internal());return}
 if len(refs)==0{writeJSON(w,404,map[string]string{"message":"Устройство не найдено"});return}
 out,e:=s.referenceDetails(r.Context(),refs,"detail");if e!=nil{writeError(w,internal());return};writeJSON(w,200,out[0])
}
func(s Server) referencesByIDs(w http.ResponseWriter,r *http.Request,_ auth.User){
 var body struct{IDs []int `json:"ids"`}
 if e:=json.NewDecoder(http.MaxBytesReader(w,r.Body,1<<20)).Decode(&body);e!=nil||len(body.IDs)==0||len(body.IDs)>1000{writeJSON(w,400,map[string]string{"message":"Необходимо указать массив ID устройств"});return}
 refs:=[]referenceRow{};seen:=map[int]bool{};ids:=[]any{};for _,id:=range body.IDs{if !seen[id]{ids=append(ids,id);seen[id]=true}}
 for start:=0;start<len(ids);start+=500{end:=start+500;if end>len(ids){end=len(ids)};batch,e:=s.referenceRows(r.Context(),"id IN ("+placeholders(end-start)+") ORDER BY id ASC",ids[start:end]...);if e!=nil{writeError(w,internal());return};refs=append(refs,batch...)}
 sort.Slice(refs,func(i,j int)bool{return refs[i].id<refs[j].id})
 out,e:=s.referenceDetails(r.Context(),refs,"byids");if e!=nil{writeError(w,internal());return};writeJSON(w,200,out)
}
func(s Server) listReferences(w http.ResponseWriter,r *http.Request,_ auth.User){
 q:=r.URL.Query();project,e:=idValue(q.Get("projectId"),0,1_000_000_000);limit,le:=idValue(q.Get("limit"),100,1000)
 offset,oe:=strconv.Atoi(q.Get("offset"));if !q.Has("offset"){offset=0;oe=nil}
 field:=q.Get("sort");if field==""{field="posDesignation"}
 sortFields:=map[string]string{"posDesignation":"posDesignation","deviceType":"deviceType","description":"description","systemCode":"systemCode","createdAt":"createdAt","updatedAt":"updatedAt"}
 field=sortFields[field];order:=strings.ToUpper(q.Get("order"));if order==""{order="ASC"}
 term:=strings.TrimSpace(q.Get("q"));if e!=nil||le!=nil||oe!=nil||offset<0||field==""||(order!="ASC"&&order!="DESC")||len([]rune(term))>255||(q.Has("q")&&term==""){writeError(w,bad("BAD_REQUEST","Некорректные параметры"));return}
 clauses:=[]string{"1=1"};args:=[]any{}
 if project!=0{clauses=append(clauses,"project_id=?");args=append(args,project)}
 if term!=""{clauses=append(clauses,"(posDesignation LIKE ? OR deviceType LIKE ? OR description LIKE ? OR systemCode LIKE ? OR parentSystem LIKE ?)");for i:=0;i<5;i++{args=append(args,"%"+term+"%")}}
 where:=strings.Join(clauses," AND ");paginated:=q.Has("limit")||q.Has("offset");total:=0
 if paginated{if e=s.DB.QueryRowContext(r.Context(),"SELECT count(*) FROM device_references WHERE "+where,args...).Scan(&total);e!=nil{writeError(w,internal());return}}
 where+=" ORDER BY "+field+" "+order
 if paginated{where+=" LIMIT ? OFFSET ?";args=append(args,limit,offset)}
 refs,e:=s.referenceRows(r.Context(),where,args...);if e!=nil{writeError(w,internal());return}
 out,e:=s.referenceDetails(r.Context(),refs,"list");if e!=nil{writeError(w,internal());return}
 if paginated{writeJSON(w,200,map[string]any{"items":out,"total":total,"limit":limit,"offset":offset});return};writeJSON(w,200,out)
}

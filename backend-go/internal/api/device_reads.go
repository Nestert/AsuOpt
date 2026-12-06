package api

import (
 "context"
 "database/sql"
 "errors"
 "net/http"
 "strings"

 "github.com/Nestert/AsuOpt/backend-go/internal/auth"
)

const deviceColumns = "id,systemCode,equipmentCode,lineNumber,cabinetName,deviceDesignation,deviceType,description,parentId,project_id,CAST(createdAt AS TEXT),CAST(updatedAt AS TEXT)"
type deviceRow struct{id,project int;system,equipment,line,cabinet,designation,kind string;description,created,updated sql.NullString;parent sql.NullInt64}
func(d *deviceRow)scan(row scanner)error{return row.Scan(&d.id,&d.system,&d.equipment,&d.line,&d.cabinet,&d.designation,&d.kind,&d.description,&d.parent,&d.project,&d.created,&d.updated)}
func(d deviceRow)value()map[string]any{return map[string]any{"id":d.id,"systemCode":d.system,"equipmentCode":d.equipment,"lineNumber":d.line,"cabinetName":d.cabinet,"deviceDesignation":d.designation,"deviceType":d.kind,"description":strOrNull(d.description),"parentId":intOrNull(d.parent),"projectId":d.project,"createdAt":isoTime(d.created),"updatedAt":isoTime(d.updated)}}
func(s Server) deviceRows(ctx context.Context,where,order string,args ...any)([]map[string]any,error){
 rows,e:=s.DB.QueryContext(ctx,"SELECT "+deviceColumns+" FROM devices WHERE "+where+" ORDER BY "+order,args...);if e!=nil{return nil,e};defer rows.Close()
 out:=[]map[string]any{};for rows.Next(){var d deviceRow;if e=d.scan(rows);e!=nil{return nil,e};out=append(out,d.value())};return out,rows.Err()
}
func(s Server) devicePage(w http.ResponseWriter,r *http.Request,search bool){
 q:=r.URL.Query();page,e:=idValue(q.Get("page"),1,1_000_000);limit,err:=idValue(q.Get("limit"),50,1000);project,pe:=idValue(q.Get("projectId"),0,1_000_000_000)
 if e!=nil||err!=nil||pe!=nil||page==0||limit==0{writeError(w,bad("BAD_REQUEST","Некорректные параметры страницы"));return}
 where:=[]string{"1=1"};args:=[]any{}
 if project!=0{where=append(where,"project_id=?");args=append(args,project)}
 if search{term:=q.Get("query");if term==""{writeError(w,bad("BAD_REQUEST","Необходимо указать параметр query для поиска"));return}
  where=append(where,"(systemCode LIKE ? OR equipmentCode LIKE ? OR deviceDesignation LIKE ? OR deviceType LIKE ? OR description LIKE ? OR lineNumber LIKE ? OR cabinetName LIKE ?)");for i:=0;i<7;i++{args=append(args,"%"+term+"%")}}
 clause:=strings.Join(where," AND ");var count int
 if e=s.DB.QueryRowContext(r.Context(),"SELECT count(*) FROM devices WHERE "+clause,args...).Scan(&count);e!=nil{writeError(w,internal());return}
 rows,e:=s.deviceRows(r.Context(),clause,"createdAt DESC LIMIT ? OFFSET ?",append(args,limit,(page-1)*limit)...);if e!=nil{writeError(w,internal());return}
 writeJSON(w,200,map[string]any{"devices":rows,"pagination":map[string]int{"total":count,"page":page,"limit":limit,"totalPages":(count+limit-1)/limit}})
}
func(s Server) listDevices(w http.ResponseWriter,r *http.Request,_ auth.User){s.devicePage(w,r,false)}
func(s Server) searchDevices(w http.ResponseWriter,r *http.Request,_ auth.User){s.devicePage(w,r,true)}
func(s Server) deviceDetail(w http.ResponseWriter,r *http.Request,_ auth.User){
 id,e:=routeID(r,"id");if e!=nil{writeError(w,missing("Устройство не найдено"));return}
 var d deviceRow;e=d.scan(s.DB.QueryRowContext(r.Context(),"SELECT "+deviceColumns+" FROM devices WHERE id=?",id))
 if errors.Is(e,sql.ErrNoRows){writeError(w,missing("Устройство не найдено"));return};if e!=nil{writeError(w,internal());return}
 children,e:=s.deviceRows(r.Context(),"parentId=?","id ASC",id);if e!=nil{writeError(w,internal());return}
 out:=d.value();out["children"]=children;out["parent"]=nil
 if d.parent.Valid{var parent deviceRow;e=parent.scan(s.DB.QueryRowContext(r.Context(),"SELECT "+deviceColumns+" FROM devices WHERE id=?",d.parent.Int64));if e==nil{out["parent"]=parent.value()}else if !errors.Is(e,sql.ErrNoRows){writeError(w,internal());return}}
 writeJSON(w,200,out)
}

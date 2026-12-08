package api

import (
 "database/sql"
 "net/http"
 "strconv"

 "github.com/Nestert/AsuOpt/backend-go/internal/auth"
)

// A read must not populate a real project with synthetic device references.
func(s Server) deviceTypes(w http.ResponseWriter,r *http.Request, reference bool){
 query:="SELECT DISTINCT deviceType FROM devices WHERE deviceType IS NOT NULL AND deviceType<>''"
 failure:="Не удалось получить уникальные типы устройств"
 args:=[]any{}
 if reference {
  query="SELECT DISTINCT deviceType FROM device_references WHERE deviceType IS NOT NULL AND deviceType<>''"
  failure+=" из справочника"
  if p:=r.URL.Query().Get("projectId");p!=""{
   id,e:=strconv.Atoi(p);if e!=nil{projectValidation(w);return}
   query+=" AND project_id=?";args=append(args,id)
  }
 }
 rows,e:=s.DB.QueryContext(r.Context(),query+" ORDER BY deviceType ASC",args...)
 fail:=func(){writeJSON(w,500,map[string]string{"error":failure})}
 if e!=nil{fail();return};defer rows.Close()
 out:=[]string{}
 for rows.Next(){var kind string;if rows.Scan(&kind)!=nil{fail();return};out=append(out,kind)}
 if rows.Err()!=nil{fail();return};writeJSON(w,200,out)
}
func(s Server) uniqueDeviceTypes(w http.ResponseWriter,r *http.Request,_ auth.User){s.deviceTypes(w,r,false)}
func(s Server) uniqueReferenceDeviceTypes(w http.ResponseWriter,r *http.Request,_ auth.User){s.deviceTypes(w,r,true)}

func(s Server) deviceTypeSignalSummary(w http.ResponseWriter,r *http.Request,_ auth.User){
 // Count distinct references, not joined signal rows, and retain devices without signals.
 query:=`SELECT dr.deviceType, COUNT(DISTINCT dr.id),
 SUM(CASE WHEN s.type='AI' THEN COALESCE(ds.count,0) ELSE 0 END),
 SUM(CASE WHEN s.type='AO' THEN COALESCE(ds.count,0) ELSE 0 END),
 SUM(CASE WHEN s.type='DI' THEN COALESCE(ds.count,0) ELSE 0 END),
 SUM(CASE WHEN s.type='DO' THEN COALESCE(ds.count,0) ELSE 0 END)
 FROM device_references dr
 LEFT JOIN device_signals ds ON ds.deviceId=dr.id
 LEFT JOIN signals s ON s.id=ds.signalId
 WHERE dr.deviceType IS NOT NULL AND dr.deviceType<>''`
 args:=[]any{}
 if p:=r.URL.Query().Get("projectId");p!=""{
  id,e:=strconv.Atoi(p);if e!=nil{projectValidation(w);return}
  query+=" AND dr.project_id=?";args=append(args,id)
 }
 fail:=func(){writeJSON(w,500,map[string]string{"error":"Не удалось получить сводную таблицу сигналов"})}
 rows,e:=s.DB.QueryContext(r.Context(),query+" GROUP BY dr.deviceType ORDER BY dr.deviceType ASC",args...)
 if e!=nil{fail();return};defer rows.Close()
 out:=[]map[string]any{}
 summary:=map[string]int64{"totalAI":0,"totalAO":0,"totalDI":0,"totalDO":0,"totalDevices":0,"totalSignals":0}
 for rows.Next(){
  var kind string;var count int64;var ai,ao,di,doCount sql.NullInt64
  if rows.Scan(&kind,&count,&ai,&ao,&di,&doCount)!=nil{fail();return}
  out=append(out,map[string]any{"deviceType":kind,"deviceCount":count,"aiCount":ai.Int64,"aoCount":ao.Int64,"diCount":di.Int64,"doCount":doCount.Int64})
  summary["totalDevices"]+=count;summary["totalAI"]+=ai.Int64;summary["totalAO"]+=ao.Int64;summary["totalDI"]+=di.Int64;summary["totalDO"]+=doCount.Int64
 }
 if rows.Err()!=nil{fail();return}
 summary["totalSignals"]=summary["totalAI"]+summary["totalAO"]+summary["totalDI"]+summary["totalDO"]
 writeJSON(w,200,map[string]any{"deviceTypeSignals":out,"summary":summary})
}

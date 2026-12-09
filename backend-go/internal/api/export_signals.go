package api

import (
 "encoding/json"
 "bytes"
 "context"
 "os/exec"
 "path/filepath"
 "net/http"
 "strconv"
 "time"

 "github.com/Nestert/AsuOpt/backend-go/internal/auth"
)

func(s Server) exportSignalsExcel(w http.ResponseWriter,r *http.Request,_ auth.User){s.exportSignals(w,r,false)}
func(s Server) exportSignalsPDF(w http.ResponseWriter,r *http.Request,_ auth.User){s.exportSignals(w,r,true)}
func(s Server) exportSignals(w http.ResponseWriter,r *http.Request,pdf bool){
 var body struct{Columns []string `json:"columns"`;IncludePLC bool `json:"include_plc"`}
 invalid:=func(){writeJSON(w,400,map[string]string{"message":"Некорректные параметры экспорта"})}
 if e:=json.NewDecoder(http.MaxBytesReader(w,r.Body,1<<20)).Decode(&body);e!=nil||len(body.Columns)>32{invalid();return}
 known:=map[string]sheetColumn{"name":{"Название сигнала",25},"type":{"Тип сигнала",15},"category":{"Категория",20},"connectionType":{"Тип подключения",20},"voltage":{"Напряжение",15},"description":{"Описание",30},"device":{"Устройство",25},"deviceType":{"Тип устройства",20},"count":{"Количество",15},"plc":{"ПЛК",20}}
 index:=map[string]int{"name":0,"type":1,"category":2,"connectionType":3,"voltage":4,"description":5,"device":6,"deviceType":7,"count":8,"plc":9}
 columns:=[]sheetColumn{};indices:=[]int{};seen:=map[string]bool{}
 for _,key:=range body.Columns{if col,ok:=known[key];ok&&key!="plc"{if seen[key]{invalid();return};seen[key]=true;columns=append(columns,col);indices=append(indices,index[key])}}
 if body.IncludePLC{columns=append(columns,known["plc"]);indices=append(indices,index["plc"])}
 if len(columns)==0{invalid();return}
 fail:=func(){format:="Excel";if pdf{format="PDF"};writeJSON(w,500,map[string]string{"message":"Ошибка сервера при экспорте сигналов в "+format})}
 // Match existing TS device association. PLC lookup uses the reference with the
 // same ID (legacy schema); a future identity migration must resolve this explicitly.
 q:=`SELECT s.name,s.type,s.category,s.connectionType,s.voltage,s.description,
 d.deviceDesignation,d.deviceType,ds.count,
 CASE WHEN d.id IS NULL THEN NULL ELSE COALESCE(NULLIF(k.plc,''),NULLIF(z.plc,''),NULLIF(dr.plcType,''),'Н/Д') END
 FROM device_signals ds LEFT JOIN signals s ON s.id=ds.signalId
 LEFT JOIN devices d ON d.id=ds.deviceId
 LEFT JOIN device_references dr ON dr.id=d.id
 LEFT JOIN kips k ON k.deviceReferenceId=dr.id
 LEFT JOIN zras z ON z.deviceReferenceId=dr.id ORDER BY ds.id`
 rows,e:=s.DB.QueryContext(r.Context(),q);if e!=nil{fail();return};defer rows.Close()
 records:=[][]any{}
 for rows.Next(){v:=make([]any,10);ptr:=make([]any,10);for i:=range v{ptr[i]=&v[i]};if rows.Scan(ptr...)!=nil{fail();return};row:=make([]any,len(indices));for i,j:=range indices{row[i]=v[j]};records=append(records,row);if len(records)>1048575||pdf&&len(records)>10000{fail();return}}
 if rows.Err()!=nil{fail();return}
 if pdf{
  if s.PDFWorker==""{fail();return}
  headers:=make([]string,len(columns));for i,col:=range columns{headers[i]=col.Header}
  payload,e:=json.Marshal(map[string]any{"headers":headers,"rows":records});if e!=nil||len(payload)>16<<20{fail();return}
  ctx,cancel:=context.WithTimeout(r.Context(),25*time.Second);defer cancel()
  cmd:=exec.CommandContext(ctx,"python3",filepath.Join(filepath.Dir(s.PDFWorker),"export_signals_pdf.py"));cmd.Stdin=bytes.NewReader(payload)
  data,e:=cmd.Output();if e!=nil||len(data)>64<<20||!bytes.HasPrefix(data,[]byte("%PDF-")){fail();return}
  w.Header().Set("Content-Type","application/pdf")
  w.Header().Set("Content-Disposition","attachment; filename=signals_export_"+time.Now().UTC().Format("2006-01-02")+".pdf")
  w.Header().Set("Content-Length",strconv.Itoa(len(data)));w.WriteHeader(200);_,_=w.Write(data);return
 }
 data,e:=makeXLSX("Сигналы устройств",columns,records,true);if e!=nil{fail();return}
 w.Header().Set("Content-Type","application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
 w.Header().Set("Content-Disposition","attachment; filename=signals_export_"+time.Now().UTC().Format("2006-01-02")+".xlsx")
 w.Header().Set("Content-Length",strconv.Itoa(len(data)))
 w.WriteHeader(200);_,_=w.Write(data)
}

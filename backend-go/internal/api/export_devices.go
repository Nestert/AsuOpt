package api

import (
 "net/http"
 "strconv"

 "github.com/Nestert/AsuOpt/backend-go/internal/auth"
)

func(s Server) exportDevices(w http.ResponseWriter,r *http.Request,_ auth.User){
 fail:=func(){writeJSON(w,500,map[string]string{"message":"Ошибка сервера при экспорте в Excel"})}
 rows,e:=s.DB.QueryContext(r.Context(),"SELECT id,systemCode,equipmentCode,lineNumber,cabinetName,deviceDesignation,deviceType,description,parentId FROM devices ORDER BY id")
 if e!=nil{fail();return};defer rows.Close()
 records:=[][]any{}
 for rows.Next(){v:=make([]any,9);ptr:=make([]any,9);for i:=range v{ptr[i]=&v[i]};if rows.Scan(ptr...)!=nil{fail();return};records=append(records,v);if len(records)>1048575{fail();return}}
 if rows.Err()!=nil{fail();return}
 cols:=[]sheetColumn{{"ID",10},{"Код системы",15},{"Код оборудования",20},{"Номер линии",15},{"Имя шкафа",20},{"Обозначение устройства",25},{"Тип устройства",20},{"Описание",30},{"ID родителя",15}}
 data,e:=makeXLSX("Список устройств",cols,records,false);if e!=nil{fail();return}
 w.Header().Set("Content-Type","application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
 w.Header().Set("Content-Disposition","attachment; filename=devices.xlsx")
 w.Header().Set("Content-Length",strconv.Itoa(len(data)))
 w.WriteHeader(200);_,_=w.Write(data)
}

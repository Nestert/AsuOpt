package api

import (
 "net/http"

 "github.com/Nestert/AsuOpt/backend-go/internal/auth"
)

// Administrative schema inventory only; no table contents or SQL execution API.
func(s Server) databaseTables(w http.ResponseWriter,r *http.Request,u auth.User){
 if u.Role!="admin"{writeError(w,&requestError{403,"FORBIDDEN","Требуются права администратора"});return}
 fail:=func(){writeJSON(w,500,map[string]any{"success":false,"message":"Ошибка при получении списка таблиц"})}
 rows,e:=s.DB.QueryContext(r.Context(),"SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")
 if e!=nil{fail();return};defer rows.Close()
 names:=[]string{}
 for rows.Next(){var name string;if rows.Scan(&name)!=nil{fail();return};names=append(names,name)}
 if rows.Err()!=nil{fail();return}
 writeJSON(w,200,map[string]any{"success":true,"tables":names})
}

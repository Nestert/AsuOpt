package api

import (
 "errors"
 "net/http"
 "time"

 "github.com/Nestert/AsuOpt/backend-go/internal/auth"
 "github.com/Nestert/AsuOpt/backend-go/internal/impact"
)

func(s Server) impactSnapshot(w http.ResponseWriter,r *http.Request,_ auth.User){
 id,e:=routeID(r,"id");if e!=nil{writeError(w,bad("INVALID_PROJECT_ID","Некорректный идентификатор проекта"));return}
 result,e:=impact.ReadProjectSnapshot(r.Context(),s.DB,int64(id))
 if e!=nil{
  switch{
   case errors.Is(e,impact.ErrProjectNotFound):writeError(w,missing("Проект не найден"))
   case errors.Is(e,impact.ErrScopeTooLarge):writeError(w,&requestError{422,"IMPACT_SCOPE_LIMIT","Слишком большой реестр для снимка; необходима ограниченная область сравнения"})
   case errors.Is(e,impact.ErrAmbiguous):writeError(w,&requestError{409,"IMPACT_REGISTRY_AMBIGUOUS","Связи или поля реестра неоднозначны; требуется проверка"})
   default:writeError(w,internal())
  };return
 }
 writeJSON(w,200,map[string]any{"schema":1,"capturedAt":time.Now().UTC().Format(time.RFC3339Nano),"snapshot":result,"scope":"registry-v1","partial":true,"limitations":[]string{"Связи с документами пока не сохранены","ЗРА и другие поля вне текущего снимка"}})
}

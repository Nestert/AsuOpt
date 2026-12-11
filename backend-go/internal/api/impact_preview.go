package api

import(
 "encoding/json"
 "errors"
 "io"
 "net/http"

 "github.com/Nestert/AsuOpt/backend-go/internal/auth"
 "github.com/Nestert/AsuOpt/backend-go/internal/impact"
)
type impactBaselineEnvelope struct{
 Schema int `json:"schema"`
 CapturedAt string `json:"capturedAt"`
 Snapshot impact.Snapshot `json:"snapshot"`
 Scope string `json:"scope"`
 Partial bool `json:"partial"`
 Limitations []string `json:"limitations"`
}
type impactPreviewInput struct{
 Baseline impactBaselineEnvelope `json:"baseline"`
 Links []impact.Link `json:"links"`
}
func(s Server) impactPreview(w http.ResponseWriter,r *http.Request,_ auth.User){
 id,e:=routeID(r,"id");if e!=nil{writeError(w,bad("INVALID_PROJECT_ID","Некорректный идентификатор проекта"));return}
 // Bounded read-only calculation. The envelope is a user-uploaded baseline,
 // not an authoritative immutable history. Coverage is not accepted as input.
 r.Body=http.MaxBytesReader(w,r.Body,3<<20)
 dec:=json.NewDecoder(r.Body);dec.DisallowUnknownFields()
 var input impactPreviewInput
 if e=dec.Decode(&input);e!=nil{
  var tooLarge *http.MaxBytesError
  if errors.As(e,&tooLarge){writeError(w,&requestError{413,"IMPACT_BODY_LIMIT","Снимок слишком большой"});return}
  writeError(w,bad("IMPACT_INVALID_BASELINE","Некорректный формат снимка"));return
 }
 if e=dec.Decode(new(any));e!=io.EOF||input.Baseline.Schema!=1||input.Baseline.Scope!="registry-v1"||!input.Baseline.Partial{
  writeError(w,bad("IMPACT_INVALID_BASELINE","Несовместимый формат снимка"));return
 }
 result,e:=impact.ReadProjectPreview(r.Context(),s.DB,int64(id),input.Baseline.Snapshot,input.Links)
 if e!=nil{
  switch {
   case errors.Is(e,impact.ErrProjectNotFound):writeError(w,missing("Проект не найден"))
   case errors.Is(e,impact.ErrInvalidBaseline):writeError(w,bad("IMPACT_INVALID_BASELINE","Снимок не соответствует идентификатору или проекту"))
   case errors.Is(e,impact.ErrInvalidLinks):writeError(w,bad("IMPACT_INVALID_LINKS","Связи не соответствуют документам и реестру проекта"))
   case errors.Is(e,impact.ErrScopeTooLarge):writeError(w,&requestError{422,"IMPACT_SCOPE_LIMIT","Слишком большая область сравнения"})
   case errors.Is(e,impact.ErrAmbiguous):writeError(w,&requestError{409,"IMPACT_REGISTRY_AMBIGUOUS","Связи или поля реестра неоднозначны"})
   default:writeError(w,internal())
  };return
 }
 writeJSON(w,200,map[string]any{"schema":1,"scope":"registry-v1","partial":true,"baselineSource":"user_supplied","evidenceSource":"manual_unpersisted","preview":result,"limitations":[]string{"Снимок предоставлен пользователем, хеш не подтверждает исторический источник","Связи временные; проверенного полного охвата нет","ЗРА и другие поля вне текущего снимка"}})
}

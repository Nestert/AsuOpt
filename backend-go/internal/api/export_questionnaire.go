package api

import (
 "bytes"
 "context"
 "encoding/json"
 "net/http"
 "os/exec"
 "path/filepath"
 "strconv"
 "time"

 "github.com/Nestert/AsuOpt/backend-go/internal/auth"
)

func(s Server) exportQuestionnaire(w http.ResponseWriter,r *http.Request,_ auth.User){
 var body struct{Devices json.RawMessage `json:"devices"`;Format string `json:"format"`}
 invalid:=func(){writeJSON(w,400,map[string]string{"message":"Не переданы данные устройств"})}
 if json.NewDecoder(http.MaxBytesReader(w,r.Body,2<<20)).Decode(&body)!=nil{invalid();return}
 var devices []map[string]json.RawMessage
 if json.Unmarshal(body.Devices,&devices)!=nil||devices==nil||len(devices)>1000{invalid();return}
 if body.Format!="pdf"&&body.Format!="word"{writeJSON(w,400,map[string]string{"message":"Неподдерживаемый формат. Используйте \"pdf\" или \"word\""});return}
 for _,d:=range devices{
  var v map[string]any
  if json.Unmarshal(d["device"],&v)!=nil||v==nil{invalid();return}
  for _,key:=range []string{"kip","zra"}{
   if b:=d[key];len(b)>0{var spec map[string]any;if json.Unmarshal(b,&spec)!=nil{invalid();return}}
  }
 }
 fail:=func(){writeJSON(w,500,map[string]string{"message":"Ошибка сервера при генерации опросного листа"})}
 if s.PDFWorker==""{fail();return}
 payload,e:=json.Marshal(body);if e!=nil||len(payload)>2<<20{fail();return}
 ctx,cancel:=context.WithTimeout(r.Context(),25*time.Second);defer cancel()
 cmd:=exec.CommandContext(ctx,"python3",filepath.Join(filepath.Dir(s.PDFWorker),"questionnaire_export.py"));cmd.Stdin=bytes.NewReader(payload)
 data,e:=cmd.Output();if e!=nil||len(data)>64<<20{fail();return}
 ext,mime,magic:="pdf","application/pdf","%PDF-"
 if body.Format=="word"{ext,mime,magic="docx","application/vnd.openxmlformats-officedocument.wordprocessingml.document","PK"}
 if !bytes.HasPrefix(data,[]byte(magic)){fail();return}
 w.Header().Set("Content-Type",mime);w.Header().Set("Content-Disposition","attachment; filename=questionnaire_"+time.Now().UTC().Format("2006-01-02")+"."+ext)
 w.Header().Set("Content-Length",strconv.Itoa(len(data)));w.WriteHeader(200);_,_=w.Write(data)
}

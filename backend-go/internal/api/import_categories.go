package api

import (
 "bytes"
 "encoding/csv"
 "encoding/json"
 "fmt"
 "io"
 "net/http"
 "os"
 "path/filepath"
 "regexp"
 "strings"
 "unicode/utf8"

 "github.com/Nestert/AsuOpt/backend-go/internal/auth"
)

var importPreviewName = regexp.MustCompile("^import-[0-9]+[.]csv$")

func(s Server) importSignalCategories(w http.ResponseWriter,r *http.Request,u auth.User){
 if !importAdmin(w,u)||!s.allowWrite(w){return}
 fail:=func(status int,msg string){writeJSON(w,status,map[string]any{"success":false,"message":msg})}
 raw,mapping,ok:=s.importCSVPayload(w,r);if !ok{return}
 reader:=csv.NewReader(bytes.NewReader(raw));reader.Comma=';';reader.FieldsPerRecord=-1
 headers,e:=reader.Read()
 if e!=nil&&e!=io.EOF{fail(400,"Некорректный CSV");return}
 ctx:=r.Context();tx,e:=s.DB.BeginTx(ctx,nil);if e!=nil{fail(500,"Ошибка при импорте");return};defer tx.Rollback()
 count:=int64(0);stamp:=nowSQL()
 for{
  record,e:=reader.Read();if e==io.EOF{break};if e!=nil{fail(400,"Некорректный CSV");return}
  values:=map[string]string{};for i,v:=range record{if i<len(headers){values[headers[i]]=v}}
  get:=func(key,fallback string)(string,bool){if column:=mapping[key];column!=""{if v,ok:=values[column];ok{return v,true}};v,ok:=values[fallback];return v,ok}
  category,_:=get("category","Категория");kind,_:=get("signalType","Вид сигнала");description,_:=get("description","Описание сигнала")
  if category==""||kind==""||description==""{continue}
  var connection,voltage any
  if v,ok:=get("connectionType","Тип подключения");ok{connection=v}
  if v,ok:=get("voltage","Напряжение");ok{voltage=v}
  name:=category+" - "+description;kind=canonicalSignalType(kind)
  result,e:=tx.ExecContext(ctx,"INSERT INTO signals(name,type,description,totalCount,category,connectionType,voltage,createdAt,updatedAt) SELECT ?,?,?,0,?,?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM signals WHERE name=? AND type=? AND category=?)",name,kind,description,category,connection,voltage,stamp,stamp,name,kind,category)
  if e!=nil{fail(500,"Ошибка при импорте");return}
  added,e:=result.RowsAffected();if e!=nil{fail(500,"Ошибка при импорте");return};count+=added
 }
 if tx.Commit()!=nil{fail(500,"Ошибка при импорте");return}
 writeJSON(w,200,map[string]any{"success":true,"message":fmt.Sprintf("Успешно импортировано %d категорий сигналов",count),"count":count})
}

func(s Server) importCSVPayload(w http.ResponseWriter,r *http.Request)([]byte,map[string]string,bool){
 fail:=func(status int,msg string){writeJSON(w,status,map[string]any{"success":false,"message":msg})}
 var raw []byte
 var filename string
 var mapping map[string]string
 var mapRaw json.RawMessage
 if strings.HasPrefix(r.Header.Get("Content-Type"),"multipart/form-data"){
  r.Body=http.MaxBytesReader(w,r.Body,maxCSVBytes+(1<<20))
  if e:=r.ParseMultipartForm(1<<20);e!=nil{fail(400,"Некорректная форма загрузки");return nil,nil,false}
  defer r.MultipartForm.RemoveAll()
  filename=r.FormValue("tempFileName")
  if value:=r.FormValue("columnMap");value!=""{mapRaw=json.RawMessage(value)}
  f,h,e:=r.FormFile("file")
  if e==nil{
   defer f.Close()
   if !strings.EqualFold(filepath.Ext(h.Filename),".csv"){fail(400,"Разрешены только CSV файлы");return nil,nil,false}
   raw,e=io.ReadAll(io.LimitReader(f,maxCSVBytes+1));if e!=nil{fail(400,"Не удалось прочитать CSV");return nil,nil,false}
  }else if e!=http.ErrMissingFile{fail(400,"Некорректная форма загрузки");return nil,nil,false}
 }else{
  b,ok:=projectObject(w,r);if !ok{return nil,nil,false}
  if b["tempFileName"]!=nil{if json.Unmarshal(b["tempFileName"],&filename)!=nil{fail(400,"Некорректное имя файла");return nil,nil,false}}
  mapRaw=b["columnMap"]
  var serialized string
  if len(mapRaw)>0&&json.Unmarshal(mapRaw,&serialized)==nil{mapRaw=json.RawMessage(serialized)}
 }
 if len(mapRaw)>0&&json.Unmarshal(mapRaw,&mapping)!=nil{fail(400,"Некорректное сопоставление колонок");return nil,nil,false}
 if raw==nil{
  if filename==""{fail(400,"Файл не найден");return nil,nil,false}
  if !importPreviewName.MatchString(filename){fail(400,"Некорректное имя файла");return nil,nil,false}
  root:=filepath.Join(s.FixtureRoot,"uploads")
  resolved,e:=filepath.EvalSymlinks(root);if e!=nil||resolved!=root{fail(400,"Файл не найден");return nil,nil,false}
  file:=filepath.Join(root,filename)
  info,e:=os.Lstat(file);if e!=nil||!info.Mode().IsRegular(){fail(400,"Файл не найден");return nil,nil,false}
  if info.Size()>maxCSVBytes{uploadTooLarge(w);return nil,nil,false}
  f,e:=os.Open(file);if e!=nil{fail(400,"Файл не найден");return nil,nil,false};defer f.Close()
  raw,e=io.ReadAll(io.LimitReader(f,maxCSVBytes+1));if e!=nil{fail(400,"Не удалось прочитать CSV");return nil,nil,false}
 }
 if len(raw)>maxCSVBytes{uploadTooLarge(w);return nil,nil,false}
 if !utf8.Valid(raw){fail(400,"Некорректный CSV");return nil,nil,false}
 return raw,mapping,true
}

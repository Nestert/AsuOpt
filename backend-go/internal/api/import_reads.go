package api

import (
 "bytes"
 "encoding/csv"
 "fmt"
 "io"
 "net/http"
 "os"
 "path/filepath"
 "strings"
 "unicode/utf8"

 "github.com/Nestert/AsuOpt/backend-go/internal/auth"
)

func importAdmin(w http.ResponseWriter,u auth.User)bool{
 if u.Role!="admin"{writeError(w,&requestError{403,"FORBIDDEN","Требуются права администратора"});return false}
 return true
}
func(s Server) importStats(w http.ResponseWriter,r *http.Request,u auth.User){
 if !importAdmin(w,u){return}
 var refs,kips,zras int64
 if e:=s.DB.QueryRowContext(r.Context(),`SELECT (SELECT count(*) FROM device_references),(SELECT count(*) FROM kips),(SELECT count(*) FROM zras)`).Scan(&refs,&kips,&zras);e!=nil{
  writeJSON(w,500,map[string]any{"success":false,"message":"Ошибка при получении статистики"});return
 }
 writeJSON(w,200,map[string]any{"success":true,"stats":map[string]int64{"deviceReferences":refs,"kips":kips,"zras":zras}})
}
type csvSample struct{
 Headers []string `json:"headers"`
 SampleData []map[string]string `json:"sampleData"`
 TotalRows int `json:"totalRows"`
}
func sampleCSV(raw []byte, sep rune)(csvSample,error){
 out:=csvSample{Headers:[]string{},SampleData:[]map[string]string{}}
 if !utf8.Valid(raw){return out,fmt.Errorf("CSV must be UTF-8")}
 reader:=csv.NewReader(bytes.NewReader(raw));reader.Comma=sep;reader.FieldsPerRecord=-1
 header,e:=reader.Read();if e==io.EOF{return out,nil};if e!=nil{return out,e}
 out.Headers=header
 for {row,e:=reader.Read();if e==io.EOF{break};if e!=nil{return out,e};out.TotalRows++
  if len(out.SampleData)<3{v:=map[string]string{};for i,x:=range row{key:=fmt.Sprintf("_%d",i);if i<len(header){key=header[i]};v[key]=x};out.SampleData=append(out.SampleData,v)}
 }
 return out,nil
}
func analyzeCSV(raw []byte)(csvSample,error){
 comma,e:=sampleCSV(raw,',')
 if e==nil&&len(comma.Headers)>1{return comma,nil}
 semi,other:=sampleCSV(raw,';')
 if other==nil&&(e!=nil||len(semi.Headers)>len(comma.Headers)){return semi,nil}
 return comma,e
}
const maxCSVBytes=10<<20
func(s Server) analyzeImport(w http.ResponseWriter,r *http.Request,u auth.User){
 if !importAdmin(w,u)||!s.allowWrite(w){return}
 fail:=func(status int,msg string){writeJSON(w,status,map[string]any{"success":false,"message":msg})}
 r.Body=http.MaxBytesReader(w,r.Body,maxCSVBytes+(1<<20))
 if !strings.HasPrefix(r.Header.Get("Content-Type"),"multipart/form-data"){fail(400,"Файл не найден");return}
 if e:=r.ParseMultipartForm(1<<20);e!=nil{fail(400,"Некорректная форма загрузки");return};defer r.MultipartForm.RemoveAll()
 f,h,e:=r.FormFile("file");if e!=nil{fail(400,"Файл не найден");return};defer f.Close()
 if !strings.EqualFold(filepath.Ext(h.Filename),".csv"){fail(400,"Разрешены только CSV файлы");return}
 raw,e:=io.ReadAll(io.LimitReader(f,maxCSVBytes+1));if e!=nil{writeError(w,internal());return}
 if len(raw)>maxCSVBytes{uploadTooLarge(w);return}
 sample,e:=analyzeCSV(raw);if e!=nil{fail(400,"Некорректный CSV");return}
 // A temporary import file is created only in the explicitly marked fixture.
 root:=filepath.Join(s.FixtureRoot,"uploads")
 resolved,e:=filepath.EvalSymlinks(root);if e!=nil||resolved!=root{writeError(w,internal());return}
 dest,e:=os.CreateTemp(root,"import-*.csv");if e!=nil{writeError(w,internal());return}
 name:=dest.Name();ok:=false;defer func(){if !ok{_ = os.Remove(name)}}()
 n,e:=dest.Write(raw);closeErr:=dest.Close();if e!=nil||closeErr!=nil||n!=len(raw){writeError(w,internal());return};ok=true
 writeJSON(w,200,map[string]any{"success":true,"tempFileName":filepath.Base(name),"headers":sample.Headers,"sampleData":sample.SampleData,"totalRows":sample.TotalRows})
}

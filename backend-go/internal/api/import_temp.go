package api

import (
 "encoding/json"
 "io"
 "net/http"
 "os"
 "path/filepath"
 "regexp"
 "strings"
 "unicode/utf8"

 "github.com/Nestert/AsuOpt/backend-go/internal/auth"
)

var fixtureCSVName=regexp.MustCompile("^[A-Za-z0-9_-][A-Za-z0-9._-]{0,250}[.][Cc][Ss][Vv]$")

// Import only a CSV already provisioned inside the synthetic fixture's tmp
// directory. No arbitrary server-side paths or non-CSV assets are supported.
func(s Server) importFromTemp(w http.ResponseWriter,r *http.Request,u auth.User){
 if !importAdmin(w,u)||!s.allowWrite(w){return}
 b,ok:=projectObject(w,r);if !ok{return}
 var name,kind string
 if json.Unmarshal(b["fileName"],&name)!=nil||json.Unmarshal(b["type"],&kind)!=nil{projectValidation(w);return}
 name=strings.TrimSpace(name)
 if !fixtureCSVName.MatchString(name)||(kind!="kip"&&kind!="zra"){projectValidation(w);return}
 fail:=func(status int,msg string){writeJSON(w,status,map[string]any{"success":false,"message":msg})}
 root:=filepath.Join(s.FixtureRoot,"tmp")
 resolved,e:=filepath.EvalSymlinks(root);if e!=nil||resolved!=root{fail(400,"Файл не найден");return}
 file:=filepath.Join(root,name)
 info,e:=os.Lstat(file);if e!=nil||!info.Mode().IsRegular(){fail(400,"Файл не найден");return}
 if info.Size()>maxCSVBytes{uploadTooLarge(w);return}
 f,e:=os.Open(file);if e!=nil{fail(400,"Файл не найден");return};defer f.Close()
 raw,e:=io.ReadAll(io.LimitReader(f,maxCSVBytes+1));if e!=nil{fail(400,"Не удалось прочитать CSV");return}
 if len(raw)>maxCSVBytes{uploadTooLarge(w);return}
 if !utf8.Valid(raw){fail(400,"Некорректный CSV");return}
 s.importDeviceCSV(w,r,kind,1,raw,nil)
}

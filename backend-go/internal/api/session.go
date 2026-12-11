package api

import (
 "database/sql"
 "encoding/json"
 "errors"
 "io"
 "net/http"
 "net/mail"
 "strings"
 "time"
 "unicode/utf8"

 "github.com/golang-jwt/jwt/v5"
 "github.com/Nestert/AsuOpt/backend-go/internal/auth"
 "github.com/mattn/go-sqlite3"
 "golang.org/x/crypto/bcrypt"
)
type credentials struct{Username string `json:"username"`;Email string `json:"email"`;Password string `json:"password"`}
type account struct{auth.User;Active bool;Hash string;Created,Updated sql.NullString}
func(a account)value()map[string]any{return map[string]any{"id":a.ID,"username":a.Username,"email":a.Email,"role":a.Role,"isActive":a.Active,"createdAt":isoTime(a.Created),"updatedAt":isoTime(a.Updated)}}
func(a *account)scan(row scanner)error{return row.Scan(&a.ID,&a.Username,&a.Email,&a.Role,&a.Active,&a.Hash,&a.Created,&a.Updated)}
const userColumns="id,username,email,role,is_active,password,CAST(created_at AS TEXT),CAST(updated_at AS TEXT)"
func(s Server) session(w http.ResponseWriter,a account,status int){
 now:=time.Now().UTC();claims:=jwt.MapClaims{"id":a.ID,"username":a.Username,"email":a.Email,"role":a.Role,"iat":now.Unix(),"exp":now.Add(24*time.Hour).Unix()}
 token,e:=jwt.NewWithClaims(jwt.SigningMethodHS256,claims).SignedString(s.Secret);if e!=nil{writeError(w,internal());return}
 writeJSON(w,status,map[string]any{"token":token,"user":a.value()})
}
func validBody(w http.ResponseWriter,r *http.Request)(credentials,bool){
 var c credentials
 // No password or raw request is logged.
 r.Body=http.MaxBytesReader(w,r.Body,16<<10);d:=json.NewDecoder(r.Body)
 if e:=d.Decode(&c);e!=nil{writeError(w,bad("VALIDATION_ERROR","Некорректные параметры запроса"));return c,false}
 var extra any;if e:=d.Decode(&extra);e!=io.EOF{writeError(w,bad("VALIDATION_ERROR","Некорректные параметры запроса"));return c,false}
 c.Username=strings.TrimSpace(c.Username);c.Email=strings.TrimSpace(c.Email)
 return c,true
}
func(s Server) login(w http.ResponseWriter,r *http.Request){
 c,ok:=validBody(w,r);if !ok{return}
 if c.Username==""||utf8.RuneCountInString(c.Username)>100||c.Password==""||len(c.Password)>255{writeError(w,bad("VALIDATION_ERROR","Некорректные параметры запроса"));return}
 var a account;e:=a.scan(s.DB.QueryRowContext(r.Context(),"SELECT "+userColumns+" FROM users WHERE username=?",c.Username))
 if errors.Is(e,sql.ErrNoRows){writeError(w,bad("INVALID_CREDENTIALS","Неверное имя пользователя или пароль"));return}
 if e!=nil{writeError(w,internal());return}
 if !a.Active{writeError(w,&requestError{401,"ACCOUNT_INACTIVE","Аккаунт пользователя не активен"});return}
 if bcrypt.CompareHashAndPassword([]byte(a.Hash),[]byte(c.Password))!=nil{writeError(w,bad("INVALID_CREDENTIALS","Неверное имя пользователя или пароль"));return}
 s.session(w,a,200)
}
func(s Server) register(w http.ResponseWriter,r *http.Request){
 if !s.WriteFixture && !(s.Pilot && s.Edit){writeError(w,&requestError{503,"WRITE_DISABLED","Регистрация отключена"});return}
 c,ok:=validBody(w,r);if !ok{return}
 n:=utf8.RuneCountInString(c.Username);address,e:=mail.ParseAddress(c.Email)
 if n<3||n>50||e!=nil||address.Address!=c.Email||address.Name!=""||utf8.RuneCountInString(c.Email)>100||len(c.Password)<6||len(c.Password)>72{
  writeError(w,bad("VALIDATION_ERROR","Некорректные параметры запроса"));return
 }
 var existing int;e=s.DB.QueryRowContext(r.Context(),"SELECT count(*) FROM users WHERE username=? OR email=?",c.Username,c.Email).Scan(&existing)
 if e!=nil{writeError(w,internal());return};if existing>0{writeError(w,&requestError{409,"CONFLICT","Пользователь с таким именем или email уже существует"});return}
 hash,e:=bcrypt.GenerateFromPassword([]byte(c.Password),12);if e!=nil{writeError(w,internal());return}
 now:=time.Now().UTC().Format("2006-01-02 15:04:05.000 +00:00")
 result,e:=s.DB.ExecContext(r.Context(),"INSERT INTO users(username,email,password,role,is_active,created_at,updated_at) VALUES(?,?,?,'user',1,?,?)",c.Username,c.Email,string(hash),now,now)
 if e!=nil{
  var sqlErr sqlite3.Error;if errors.As(e,&sqlErr)&&(sqlErr.ExtendedCode==sqlite3.ErrConstraintUnique||sqlErr.ExtendedCode==sqlite3.ErrConstraintPrimaryKey){
   writeError(w,&requestError{409,"CONFLICT","Пользователь с таким именем или email уже существует"});return
  };writeError(w,internal());return
 }
 id,e:=result.LastInsertId();if e!=nil{writeError(w,internal());return}
 var a account;if e=a.scan(s.DB.QueryRowContext(r.Context(),"SELECT "+userColumns+" FROM users WHERE id=?",id));e!=nil{writeError(w,internal());return}
 s.session(w,a,201)
}

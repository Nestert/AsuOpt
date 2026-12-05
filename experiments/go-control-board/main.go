// Experimental isolated read-only HTTP service. Not a production replacement.
package main

import (
 "context"
 "crypto/hmac"
 "crypto/sha256"
 "database/sql"
 "encoding/base64"
 "encoding/json"
 "errors"
 "flag"
 "fmt"
 "log"
 "net"
 "net/http"
 "net/url"
 "os"
 "path/filepath"
 "strconv"
 "strings"
 "time"

 _ "github.com/mattn/go-sqlite3"
)

type params struct { Project, Page, Size, User int; Date, Status string; Overdue, Mine int }

func positive(s string, fallback, max int)(int,error){
 if s=="" {return fallback,nil};v,e:=strconv.Atoi(s)
 if e!=nil||v<1||v>max{return 0,errors.New("invalid integer")};return v,nil
}
func queryParams(r *http.Request,user int)(params,error){
 q:=r.URL.Query(); p:=params{User:user};var e error
 if p.Project,e=positive(q.Get("projectId"),0,1_000_000_000);e!=nil||p.Project==0{return p,errors.New("invalid project")}
 if p.Page,e=positive(q.Get("page"),1,1_000_000);e!=nil{return p,e}
 if p.Size,e=positive(q.Get("pageSize"),50,100);e!=nil{return p,e}
 p.Date=q.Get("date");if p.Date==""{p.Date=time.Now().UTC().Format("2006-01-02")}
 if _,e=time.Parse("2006-01-02",p.Date);e!=nil{return p,e}
 p.Status=q.Get("status");if p.Status==""{p.Status="all"}
 switch p.Status{case "all","draft","in_review","returned","approved":default:return p,errors.New("invalid status")}
 for _,k:=range []string{"overdue","mine"}{v:=q.Get(k);if v==""{v="0"};if v!="0"&&v!="1"{return p,errors.New("invalid filter")};n,_:=strconv.Atoi(v);if k=="overdue"{p.Overdue=n}else{p.Mine=n}}
 return p,nil
}

// The benchmark uses the same signed synthetic JWT and active-user lookup.
// The executable refuses to open any DB without an explicit synthetic fixture marker.
func authenticate(ctx context.Context,db *sql.DB,header,secret string)(int,error){
 const prefix="Bearer ";if !strings.HasPrefix(header,prefix){return 0,errors.New("unauthorized")}
 parts:=strings.Split(strings.TrimPrefix(header,prefix),".");if len(parts)!=3{return 0,errors.New("invalid token")}
 var alg struct{Alg string `json:"alg"`};raw,e:=base64.RawURLEncoding.DecodeString(parts[0]);if e!=nil||json.Unmarshal(raw,&alg)!=nil||alg.Alg!="HS256"{return 0,errors.New("invalid token")}
 mac:=hmac.New(sha256.New,[]byte(secret));mac.Write([]byte(parts[0]+"."+parts[1]));sig,e:=base64.RawURLEncoding.DecodeString(parts[2]);if e!=nil||!hmac.Equal(mac.Sum(nil),sig){return 0,errors.New("invalid token")}
 var payload struct{ID int `json:"id"`;Exp int64 `json:"exp"`;Nbf int64 `json:"nbf"`}
 raw,e=base64.RawURLEncoding.DecodeString(parts[1]);if e!=nil||json.Unmarshal(raw,&payload)!=nil||payload.ID<=0{return 0,errors.New("invalid token")}
 now:=time.Now().Unix();if (payload.Exp>0&&now>=payload.Exp)||(payload.Nbf>0&&now<payload.Nbf){return 0,errors.New("invalid token")}
 var active bool;var name string
 if e=db.QueryRowContext(ctx,"SELECT username,is_active FROM users WHERE id=?",payload.ID).Scan(&name,&active);e!=nil||!active||!strings.HasPrefix(name,"bench-user-"){return 0,errors.New("unauthorized")}
 return payload.ID,nil
}

func main(){
 dbPath:=flag.String("db","","synthetic database path");connections:=flag.Int("connections",1,"read-only SQLite pool size");flag.Parse()
 if *dbPath==""||*connections<1||*connections>8{log.Fatal("use --db and --connections 1..8")}
 path,e:=filepath.Abs(*dbPath);if e!=nil{log.Fatal(e)}
 marker,e:=os.ReadFile(filepath.Join(filepath.Dir(path),".asuopt-synthetic-fixture"));if e!=nil||string(marker)!="AsuOpt synthetic Go benchmark\n"||filepath.Base(path)!="database.sqlite"{log.Fatal("refusing non-synthetic database")}
 secret:=os.Getenv("ASUOPT_BENCH_SECRET");if secret==""{log.Fatal("synthetic secret required")}
 uri:=url.URL{Scheme:"file",Path:path,RawQuery:"mode=ro&_query_only=on&_busy_timeout=5000"}
 db,e:=sql.Open("sqlite3",uri.String());if e!=nil{log.Fatal(e)};defer db.Close()
 db.SetMaxOpenConns(*connections);db.SetMaxIdleConns(*connections)
 var projects int;if e=db.QueryRow("SELECT count(*) FROM projects WHERE code='BENCH'").Scan(&projects);e!=nil||projects!=1{log.Fatal("synthetic project missing")}
 mux:=http.NewServeMux()
 mux.HandleFunc("/api/documents/control-board-page",func(w http.ResponseWriter,r *http.Request){
  if r.Method!="GET"{http.Error(w,"read-only",http.StatusMethodNotAllowed);return}
  user,e:=authenticate(r.Context(),db,r.Header.Get("Authorization"),secret);if e!=nil{http.Error(w,"unauthorized",401);return}
  p,e:=queryParams(r,user);if e!=nil{http.Error(w,"invalid query",400);return}
  var code string;if e=db.QueryRowContext(r.Context(),"SELECT code FROM projects WHERE id=?",p.Project).Scan(&code);e!=nil||code!="BENCH"{http.Error(w,"project not found",404);return}
  response,e:=board(r.Context(),db,p);if e!=nil{log.Printf("board: %v",e);http.Error(w,"benchmark query failed",500);return}
  w.Header().Set("Content-Type","application/json");enc:=json.NewEncoder(w);enc.SetEscapeHTML(false);if e=enc.Encode(response);e!=nil{log.Print(e)}
 })
 listener,e:=net.Listen("tcp","127.0.0.1:0");if e!=nil{log.Fatal(e)}
 var sqliteVersion string;if e=db.QueryRow("SELECT sqlite_version()").Scan(&sqliteVersion);e!=nil{log.Fatal(e)}
 fmt.Println("SQLITE_VERSION "+sqliteVersion)
 fmt.Println("READY http://"+listener.Addr().String())
 server:=&http.Server{Handler:mux,ReadHeaderTimeout:5*time.Second,WriteTimeout:30*time.Second,MaxHeaderBytes:16<<10}
 log.Fatal(server.Serve(listener))
}

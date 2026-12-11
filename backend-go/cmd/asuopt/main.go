// Standalone Go backend under phased migration. Synthetic fixture only.
package main

import (
 "database/sql"
 "flag"
 "fmt"
 "log"
 "net"
 "net/http"
 "net/url"
 "os"
 "path/filepath"
 "time"

 "github.com/Nestert/AsuOpt/backend-go/internal/api"
 _ "github.com/mattn/go-sqlite3"
)
func main(){
 file:=flag.String("db","","synthetic fixture database");connections:=flag.Int("connections",4,"read connections 1..8");writeFixture:=flag.Bool("write-fixture",false,"allow writes only to marked synthetic fixture");pdfWorker:=flag.String("pdf-worker","","explicit path to existing Python PDF renderer");webRoot:=flag.String("web-root","","explicit separate React build directory");port:=flag.Int("port",0,"loopback port (0 chooses an available port)");profile:=flag.String("profile","","explicit synthetic preview profile JSON");flag.Parse();if *profile!=""{count:=0;flag.Visit(func(f *flag.Flag){count++});if count!=1||flag.NArg()!=0{log.Fatal("profile cannot be combined with other options")};c,err:=loadPreviewProfile(*profile);if err!=nil{log.Fatal(err)};*file=c.Database;*webRoot=c.Frontend;*pdfWorker=c.PDFWorker;*port=c.Port;*connections=c.Connections;*writeFixture=c.WriteFixture}
 if *file==""||*connections<1||*connections>8||*port<0||*port>65535{log.Fatal("specify --db and connections 1..8")}
 p,e:=filepath.Abs(*file);if e!=nil{log.Fatal(e)}
 marker,e:=os.ReadFile(filepath.Join(filepath.Dir(p),".asuopt-synthetic-fixture"));if e!=nil||string(marker)!="AsuOpt synthetic Go benchmark\n"||filepath.Base(p)!="database.sqlite"{log.Fatal("migration backend refuses non-synthetic DB")}
 secret:=os.Getenv("ASUOPT_GO_JWT_SECRET");if len(secret)<32{log.Fatal("explicit synthetic JWT secret required")}
 query:="mode=ro&_query_only=on&_busy_timeout=5000";if *writeFixture{query="mode=rw&_foreign_keys=on&_busy_timeout=5000&_txlock=immediate";*connections=1}
 // SQLite file URIs require forward slashes and a leading slash before a Windows drive.
 uriPath:=filepath.ToSlash(p)
 if volume:=filepath.VolumeName(p);volume!=""{
  if len(volume)!=2||volume[1]!=':'{log.Fatal("only local fixture paths supported")}
  uriPath="/"+uriPath
 }
 uri:=url.URL{Scheme:"file",Path:uriPath,RawQuery:query}
 db,e:=sql.Open("sqlite3",uri.String());if e!=nil{log.Fatal(e)};defer db.Close()
 db.SetMaxOpenConns(*connections);db.SetMaxIdleConns(*connections)
 if e=db.Ping();e!=nil{log.Fatal(e)}
 handler:=api.Server{DB:db,Secret:[]byte(secret),WriteFixture:*writeFixture,FixtureRoot:filepath.Dir(p),PDFWorker:*pdfWorker}.Handler();if *webRoot!=""{var closeRoot func();handler,closeRoot,e=withFrontend(handler,*webRoot,filepath.Dir(p));if e!=nil{log.Fatal(e)};defer closeRoot()};listener,e:=net.Listen("tcp",fmt.Sprintf("127.0.0.1:%d",*port));if e!=nil{log.Fatal(e)}
 fmt.Println("READY http://"+listener.Addr().String())
 server:=http.Server{Handler:handler,ReadHeaderTimeout:5*time.Second,WriteTimeout:30*time.Second,IdleTimeout:60*time.Second,MaxHeaderBytes:16<<10}
 log.Fatal(server.Serve(listener))
}

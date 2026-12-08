package api

import (
 "database/sql"
 "encoding/json"
 "net/http/httptest"
 "testing"
 "github.com/Nestert/AsuOpt/backend-go/internal/auth"
)

func TestImportAssignmentFixture(t *testing.T){
 db,e:=sql.Open("sqlite3",":memory:");if e!=nil{t.Fatal(e)};defer db.Close();db.SetMaxOpenConns(1)
 for _,q:=range []string{
  "CREATE TABLE signals(id INTEGER PRIMARY KEY,category TEXT,totalCount INTEGER,updatedAt TEXT)",
  "CREATE TABLE device_references(id INTEGER PRIMARY KEY,project_id INTEGER,posDesignation TEXT,deviceType TEXT,description TEXT)",
  "CREATE TABLE kips(deviceReferenceId INTEGER,connectionScheme TEXT)",
  "CREATE TABLE zras(deviceReferenceId INTEGER,category TEXT)",
  "CREATE TABLE devices(id INTEGER PRIMARY KEY,project_id INTEGER,deviceDesignation TEXT,deviceType TEXT,description TEXT,systemCode TEXT,equipmentCode TEXT,lineNumber TEXT,cabinetName TEXT,parentId INTEGER,createdAt TEXT,updatedAt TEXT)",
  "CREATE TABLE device_signals(id INTEGER PRIMARY KEY,deviceId INTEGER,signalId INTEGER,count INTEGER,createdAt TEXT,updatedAt TEXT)",
  "INSERT INTO signals VALUES(1,'КИП AI',0,''),(2,'КИП AI 2-провод',0,''),(3,'ЗРА',0,'')",
  "INSERT INTO device_references VALUES(10,1,'A','Прибор',''),(11,1,'B','Прибор',''),(12,2,'C','Прибор',''),(13,1,'D','Клапан','')",
  "INSERT INTO kips VALUES(10,' КИП AI '),(11,'КИП AI 2-провод'),(12,'КИП AI')",
  "INSERT INTO zras VALUES(13,'ЗРА')",
 }{if _,e=db.Exec(q);e!=nil{t.Fatal(e)}}
 s:=Server{DB:db,WriteFixture:true}
 admin:=auth.User{Role:"admin"}
 call:=func(all bool,key string,user auth.User,status,count int){
  req:=httptest.NewRequest("POST","/api/import/assign-signals?projectId=1",nil);req.SetPathValue("deviceType",key);w:=httptest.NewRecorder()
  s.importAssign(w,req,user,all);if w.Code!=status{t.Fatalf("status %d want %d %s",w.Code,status,w.Body.String())}
  if count>=0{var got struct{Count int; Success bool};if e:=json.Unmarshal(w.Body.Bytes(),&got);e!=nil||!got.Success||got.Count!=count{t.Fatalf("count %d want %d: %s",got.Count,count,w.Body.String())}}
 }
 call(false,"КИП AI",auth.User{Role:"user"},403,-1)
 call(false,"КИП AI",admin,200,1)
 call(false,"КИП AI",admin,200,0)
 if _,e=db.Exec("UPDATE device_signals SET count=4 WHERE signalId=1");e!=nil{t.Fatal(e)}
 call(true,"",admin,200,2)
 call(true,"",admin,200,0)
 var total int;if e=db.QueryRow("SELECT totalCount FROM signals WHERE id=1").Scan(&total);e!=nil||total!=4{t.Fatalf("count %d, %v",total,e)}
 if e=db.QueryRow("SELECT COUNT(*) FROM devices WHERE project_id=2").Scan(&total);e!=nil||total!=0{t.Fatalf("unexpected project row")}
 if e=db.QueryRow("SELECT COUNT(*) FROM device_signals WHERE signalId=1").Scan(&total);e!=nil||total!=1{t.Fatalf("unexpected substring match")}
 // Conflicting reference ID is rejected; no partial assignment.
 if _,e=db.Exec("INSERT INTO device_references VALUES(14,1,'E','Прибор',''),(15,1,'F','Прибор',''); INSERT INTO kips VALUES(14,'КИП AI'),(15,'КИП AI'); INSERT INTO devices(id,project_id,deviceDesignation) VALUES(15,2,'Other')");e!=nil{t.Fatal(e)}
 call(false,"КИП AI",admin,409,-1)
 if e=db.QueryRow("SELECT COUNT(*) FROM devices WHERE id=14").Scan(&total);e!=nil||total!=0{t.Fatalf("transaction did not roll back")}
}

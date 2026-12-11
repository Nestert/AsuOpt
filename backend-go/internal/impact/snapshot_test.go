package impact

import (
 "context"
 "database/sql"
 "errors"
 "testing"
 _ "github.com/mattn/go-sqlite3"
)
func registryFixture(t *testing.T)*sql.DB{
 db,err:=sql.Open("sqlite3",":memory:");if err!=nil{t.Fatal(err)};db.SetMaxOpenConns(1);t.Cleanup(func(){db.Close()})
 _,err=db.Exec(`
 CREATE TABLE projects(id INTEGER PRIMARY KEY);
 INSERT INTO projects VALUES(1),(2);
 CREATE TABLE devices(id INTEGER PRIMARY KEY,project_id INTEGER,deviceDesignation TEXT,deviceType TEXT,cabinetName TEXT,systemCode TEXT);
 INSERT INTO devices VALUES(7,1,'P-7','Motor','A01','SYS'),(8,2,'P-8','Motor','B01','SYS');
 CREATE TABLE device_references(id INTEGER PRIMARY KEY,project_id INTEGER,posDesignation TEXT,deviceType TEXT,systemCode TEXT);
 INSERT INTO device_references VALUES(7,1,'FIT-101','KIP','SYS'),(8,2,'FIT-201','KIP','OTHER');
 CREATE TABLE kips(id INTEGER PRIMARY KEY,deviceReferenceId INTEGER,measuringLimits TEXT,scale TEXT,measureUnit TEXT,manufacturer TEXT,article TEXT,controlPoints INTEGER);
 INSERT INTO kips VALUES(1,7,'0-10','0-16','m3/h',NULL,'00012',0),(2,8,'0-20',NULL,'bar',NULL,NULL,1);
 CREATE TABLE signals(id INTEGER PRIMARY KEY,name TEXT,type TEXT,connectionType TEXT,voltage TEXT,totalCount INTEGER);
 INSERT INTO signals VALUES(7,'Pressure','AI','2-wire','4-20 mA',999),(8,'Foreign','DO',NULL,'24V',999);
 CREATE TABLE device_signals(id INTEGER PRIMARY KEY,deviceId INTEGER,signalId INTEGER,count INTEGER);
 INSERT INTO device_signals VALUES(7,7,7,2),(8,8,8,4);
 `);if err!=nil{t.Fatal(err)};return db
}
func TestRegistrySnapshotDeterministicAndScoped(t *testing.T){
 db:=registryFixture(t);ctx:=context.Background()
 a,e:=ReadProjectSnapshot(ctx,db,1);if e!=nil{t.Fatal(e)};b,e:=ReadProjectSnapshot(ctx,db,1);if e!=nil{t.Fatal(e)}
 if a.ID!=b.ID||len(a.Objects)!=4||a.ProjectID!=1{t.Fatalf("%+v",a)}
 m:=map[string]Object{};for _,o:=range a.Objects{m[o.Key.Kind]=o;if o.Key.ID!=7{t.Fatalf("foreign object %+v",o)}}
 if m["physical_instance"].Fields["cabinet"]!="A01"||m["device_reference"].Fields["tag"]!="FIT-101"||m["device_reference"].Fields["range"]!="0-10"||m["device_reference"].Fields["scale"]!="0-16"||m["device_reference"].Fields["article"]!="00012"||m["device_reference"].Fields["quantity"]!="0"{t.Fatalf("%+v",m)}
 if _,ok:=m["device_reference"].Fields["cabinet"];ok{t.Fatal("invented cabinet link")}
 if _,ok:=m["device_reference"].Fields["manufacturer"];ok{t.Fatal("NULL became empty")}
 if m["signal_assignment"].Fields["quantity"]!="2"||m["signal_assignment"].Fields["reference"]!="7"||m["signal_assignment"].Fields["signal"]!="7"{t.Fatalf("%+v",m)}
 if _,ok:=m["signal"].Fields["quantity"];ok{t.Fatal("global total leaked")}
 var n int;if e=db.QueryRow("SELECT count(*) FROM device_signals").Scan(&n);e!=nil||n!=2{t.Fatalf("read changed DB: %v %d",e,n)}
 if _,e=db.Exec("UPDATE devices SET cabinetName='A02' WHERE id=7");e!=nil{t.Fatal(e)}
 b,e=ReadProjectSnapshot(ctx,db,1);if e!=nil{t.Fatal(e)};r,e:=Compare(a,b,nil,nil,nil);if e!=nil||len(r.Changes)!=1||r.Changes[0].Field!="cabinet"||r.Changes[0].Object.Kind!="physical_instance"{t.Fatalf("%+v %v",r,e)}
}
func TestRegistrySnapshotMissingProjectAndAmbiguousKip(t *testing.T){
 db:=registryFixture(t);ctx:=context.Background()
 if _,e:=ReadProjectSnapshot(ctx,db,99);!errors.Is(e,ErrProjectNotFound){t.Fatalf("%v",e)}
 if _,e:=db.Exec("INSERT INTO kips(id,deviceReferenceId) VALUES(3,7)");e!=nil{t.Fatal(e)}
 if _,e:=ReadProjectSnapshot(ctx,db,1);!errors.Is(e,ErrAmbiguous){t.Fatalf("%v",e)}
}
func TestRegistrySnapshotScopeLimit(t *testing.T){
 db:=registryFixture(t);ctx:=context.Background()
 if _,e:=db.Exec("WITH RECURSIVE n(x) AS (SELECT 100 UNION ALL SELECT x+1 FROM n WHERE x<2200) INSERT INTO devices(id,project_id) SELECT x,1 FROM n");e!=nil{t.Fatal(e)}
 if _,e:=ReadProjectSnapshot(ctx,db,1);!errors.Is(e,ErrScopeTooLarge){t.Fatalf("%v",e)}
}

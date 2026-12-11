package api

import(
 "context"
 "database/sql"
 "testing"
 _ "github.com/mattn/go-sqlite3"
)
func recoveryDB(t *testing.T)*sql.DB{
 db,e:=sql.Open("sqlite3",":memory:");if e!=nil{t.Fatal(e)};db.SetMaxOpenConns(1);t.Cleanup(func(){db.Close()})
 _,e=db.Exec(`CREATE TABLE document_versions(id INTEGER PRIMARY KEY,document_id INTEGER,version_number INTEGER,filename TEXT,storage_path TEXT,mime_type TEXT,file_size INTEGER,change_comment TEXT,uploaded_by INTEGER,created_at TEXT);
 INSERT INTO document_versions VALUES(1,1,1,'a.txt','uploads/documents/a.txt','text/plain',5,NULL,NULL,'2026-01-01'),(2,1,2,'b.txt','uploads/documents/b.txt','text/plain',5,NULL,NULL,'2026-01-02');
 CREATE TABLE document_comparisons(id INTEGER PRIMARY KEY,document_id INTEGER,base_version_id INTEGER,target_version_id INTEGER,status TEXT,started_at TEXT,finished_at TEXT,report_text TEXT,report_json TEXT,warnings TEXT);
 INSERT INTO document_comparisons VALUES(1,1,1,2,'PENDING',NULL,NULL,NULL,NULL,NULL),(2,1,1,2,'RUNNING','old',NULL,NULL,NULL,NULL),(3,1,1,2,'DONE','old','old','preserve',NULL,NULL),(4,1,1,2,'FAILED','old','old','preserve',NULL,NULL),(5,1,1,99,'PENDING',NULL,NULL,NULL,NULL,NULL);`);if e!=nil{t.Fatal(e)};return db
}
func TestRecoverInterruptedFixtureComparisons(t *testing.T){
 db:=recoveryDB(t);s:=Server{DB:db,WriteFixture:true};r,e:=s.RecoverFixtureComparisons(context.Background());if e!=nil{t.Fatal(e)}
 if r.Found!=3||r.Done!=2||r.Failed!=0||len(r.Unresolved)!=1||r.Unresolved[0]!=5{t.Fatalf("%+v",r)}
 var count int;if e=db.QueryRow("SELECT count(*) FROM document_comparisons WHERE id IN (3,4) AND report_text='preserve'").Scan(&count);e!=nil||count!=2{t.Fatal("terminal records changed",e,count)}
 r,e=s.RecoverFixtureComparisons(context.Background());if e!=nil||r.Found!=1||len(r.Unresolved)!=1{t.Fatalf("%+v %v",r,e)}
}
func TestRecoveryRefusesReadOnlyAndOversize(t *testing.T){
 db:=recoveryDB(t);if _,e:=(Server{DB:db}).RecoverFixtureComparisons(context.Background());e==nil{t.Fatal("read-only recovery accepted")}
 if _,e:=db.Exec("WITH RECURSIVE n(x) AS (SELECT 100 UNION ALL SELECT x+1 FROM n WHERE x<120) INSERT INTO document_comparisons(id,document_id,base_version_id,target_version_id,status) SELECT x,1,1,2,'PENDING' FROM n");e!=nil{t.Fatal(e)}
 if _,e:=(Server{DB:db,WriteFixture:true}).RecoverFixtureComparisons(context.Background());e==nil{t.Fatal("oversize recovery accepted")}
 var status string;if e:=db.QueryRow("SELECT status FROM document_comparisons WHERE id=1").Scan(&status);e!=nil||status!="PENDING"{t.Fatal("changed before preflight check",e,status)}
}

package impact

import(
 "context"
 "errors"
 "testing"
)
func TestProjectPreviewReadOnlyAndEvidence(t *testing.T){
 db:=registryFixture(t);ctx:=context.Background()
 if _,e:=db.Exec(`CREATE TABLE documents(id INTEGER PRIMARY KEY,project_id INTEGER,name TEXT);
 CREATE TABLE document_versions(id INTEGER PRIMARY KEY,document_id INTEGER,version_number INTEGER);
 INSERT INTO documents VALUES(1,1,'Э3'),(2,1,'ТЭ4'),(3,1,'Опросный лист'),(4,2,'Другой проект');
 INSERT INTO document_versions VALUES(10,1,1),(11,1,2),(20,2,1),(40,4,1);`);e!=nil{t.Fatal(e)}
 a,e:=ReadProjectSnapshot(ctx,db,1);if e!=nil{t.Fatal(e)}
 same,e:=ReadProjectPreview(ctx,db,1,a,nil);if e!=nil||!same.Identical||len(same.Result.Changes)!=0{t.Fatalf("%+v %v",same,e)}
 if _,e=db.Exec("UPDATE devices SET cabinetName='A02' WHERE id=7");e!=nil{t.Fatal(e)}
 changed,e:=ReadProjectSnapshot(ctx,db,1);if e!=nil{t.Fatal(e)}
 r,e:=ReadProjectPreview(ctx,db,1,a,nil);if e!=nil{t.Fatal(e)}
 if len(r.Result.Changes)!=1||r.Result.Counts.Incomplete!=3||r.Result.Counts.Clear!=0||r.CurrentID!=changed.ID{t.Fatalf("%+v",r)}
 key:=ObjectKey{Kind:"physical_instance",ID:7}
 links:=[]Link{{ID:"a",ProjectID:1,DocumentID:1,VersionID:10,Object:key,Field:"cabinet",Scope:"A01",Evidence:"лист 1",Confirmed:true},{ID:"b",ProjectID:1,DocumentID:2,VersionID:20,Object:key,Field:"cabinet",Scope:"A02",Evidence:"лист 2",Confirmed:true}}
 r,e=ReadProjectPreview(ctx,db,1,a,links);if e!=nil{t.Fatal(e)}
 if r.Result.Counts.Review!=1||r.Result.Counts.Incomplete!=2||r.Result.Counts.Clear!=0||r.Result.Rows[0].Causes[0].Links[0].VersionID!=10||r.Result.Rows[1].State!=Review{t.Fatalf("%+v",r)}
 var v string;if e=db.QueryRow("SELECT cabinetName FROM devices WHERE id=7").Scan(&v);e!=nil||v!="A02"{t.Fatal("unexpected write",e,v)}
 links[1].VersionID=40
 if _,e=ReadProjectPreview(ctx,db,1,a,links);!errors.Is(e,ErrInvalidLinks){t.Fatalf("invalid version: %v",e)}
 a.Objects[0].Fields["tag"]="changed content"
 if _,e=ReadProjectPreview(ctx,db,1,a,nil);!errors.Is(e,ErrInvalidBaseline){t.Fatalf("invalid baseline: %v",e)}
}
func TestSnapshotFingerprintCanonical(t *testing.T){
 db:=registryFixture(t);a,e:=ReadProjectSnapshot(context.Background(),db,1);if e!=nil{t.Fatal(e)}
 a.Objects[0],a.Objects[3]=a.Objects[3],a.Objects[0]
 if id,e:=snapshotID(a);e!=nil||id!=a.ID{t.Fatalf("%s %v",id,e)}
}

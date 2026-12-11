package impact

import (
 "encoding/json"
 "testing"
)
func fixture() (Snapshot, Snapshot, []Document, []Link, []Coverage) {
 key:=ObjectKey{Kind:"device_reference",ID:101}
 before:=Snapshot{ProjectID:1,ID:"A",Objects:[]Object{{Key:key,Fields:map[string]string{"cabinet":"A01","range":"0-10"}}}}
 after:=Snapshot{ProjectID:1,ID:"B",Objects:[]Object{{Key:key,Fields:map[string]string{"cabinet":"A02","range":"0-16"}}}}
 docs:=[]Document{{ID:1,VersionID:13,ProjectID:1,Title:"Э3"},{ID:2,VersionID:21,ProjectID:1,Title:"ТЭ4"},{ID:3,VersionID:31,ProjectID:1,Title:"Реестр"},{ID:4,VersionID:41,ProjectID:1,Title:"Общий вид"}}
 links:=[]Link{{ID:"old",ProjectID:1,DocumentID:1,VersionID:12,Object:key,Field:"cabinet",Scope:"A01",Evidence:"лист 2",Confirmed:true},{ID:"new",ProjectID:1,DocumentID:2,VersionID:21,Object:key,Field:"cabinet",Scope:"A02",Evidence:"лист 6",Confirmed:true},{ID:"registry-old",ProjectID:1,DocumentID:3,VersionID:31,Object:key,Field:"cabinet",Scope:"A01",Evidence:"строка 1",Confirmed:true},{ID:"registry-new",ProjectID:1,DocumentID:3,VersionID:31,Object:key,Field:"cabinet",Scope:"A02",Evidence:"строка 1",Confirmed:true},{ID:"range",ProjectID:1,DocumentID:3,VersionID:31,Object:key,Field:"range",Scope:"object",Evidence:"поле 12",Confirmed:true}}
 cov:=[]Coverage{{ProjectID:1,DocumentID:4,VersionID:41,Object:key,Field:"cabinet",BeforeID:"A",AfterID:"B",Scopes:[]string{"A01","A02"},Complete:true},{ProjectID:1,DocumentID:4,VersionID:41,Object:key,Field:"range",BeforeID:"A",AfterID:"B",Scopes:[]string{"object"},Complete:true}}
 return before,after,docs,links,cov
}
func TestMoveAndRange(t *testing.T){
 a,b,d,l,c:=fixture();before,_:=json.Marshal([]any{a,b,d,l,c})
 r,e:=Compare(a,b,d,l,c);if e!=nil{t.Fatal(e)}
 if len(r.Changes)!=2||len(r.Rows)!=4{t.Fatalf("%+v",r)}
 if r.Rows[0].State!=Incomplete||r.Rows[1].State!=Review||r.Rows[2].State!=Review||r.Rows[3].State!=Clear{t.Fatalf("%+v",r.Rows)}
 if len(r.Rows[2].Causes)!=2||len(r.Rows[2].Causes[0].Links)!=2||len(r.Rows[2].Causes[1].Links)!=1{t.Fatalf("%+v",r.Rows[2])}
 if r.Counts.Review!=2||r.Counts.Incomplete!=1||r.Counts.Clear!=1{t.Fatalf("%+v",r.Counts)}
 if r.Rows[0].Causes[0].Links[0].VersionID!=12{t.Fatal("historical evidence lost")}
 after,_:=json.Marshal([]any{a,b,d,l,c});if string(before)!=string(after){t.Fatal("input mutated")}
}
func TestMissingAndStaleCoverage(t *testing.T){
 a,b,d,l,c:=fixture()
 for _,u:=range []Coverage{{},c[0],c[1]} {
  if u.ProjectID==0{continue};u.BeforeID="stale"
  r,e:=Compare(a,b,d,l,[]Coverage{u});if e!=nil{t.Fatal(e)};if r.Rows[3].State!=Incomplete{t.Fatal("stale coverage cleared")}
 }
 c[0].ExpectedLinkIDs=[]string{"lost"}
 r,e:=Compare(a,b,d,l,c);if e!=nil{t.Fatal(e)};if r.Rows[3].State!=Incomplete{t.Fatal("lost positive cleared")}
 c[0].ExpectedLinkIDs=nil;c=append(c,c[0])
 r,e=Compare(a,b,d,l,c);if e!=nil{t.Fatal(e)};if r.Rows[3].State!=Incomplete{t.Fatal("ambiguous coverage cleared")}
}
func TestPresenceAndNoChange(t *testing.T){
 a,b,d,l,_:=fixture();b.Objects=nil
 r,e:=Compare(a,b,d,l,nil);if e!=nil{t.Fatal(e)}
 if len(r.Changes)!=1||r.Changes[0].Field!="presence"||r.Changes[0].After!=nil||r.Rows[2].State!=Review{t.Fatalf("%+v",r)}
 r,e=Compare(b,a,d,l,nil);if e!=nil||len(r.Changes)!=1||r.Changes[0].Before!=nil{t.Fatalf("%+v %v",r,e)}
 b.Objects=a.Objects;r,e=Compare(a,b,d,l,nil);if e!=nil||len(r.Changes)!=0||len(r.Rows)!=0{t.Fatalf("%+v %v",r,e)}
}
func TestBadIdentityAndLimits(t *testing.T){
 a,b,d,l,c:=fixture();b.ProjectID=2;if _,e:=Compare(a,b,d,l,c);e==nil{t.Fatal("cross project accepted")};b.ProjectID=1
 b.Objects=append(b.Objects,b.Objects[0]);if _,e:=Compare(a,b,d,l,c);e==nil{t.Fatal("duplicate ID")}
 a,b,d,l,c=fixture();d=append(d,d[0]);if _,e:=Compare(a,b,d,l,c);e==nil{t.Fatal("duplicate doc")}
 a,b,d,l,c=fixture();l=append(l,l[0]);if _,e:=Compare(a,b,d,l,c);e==nil{t.Fatal("duplicate evidence")}
 a,b,d,l,c=fixture();d=make([]Document,1001);if _,e:=Compare(a,b,d,l,c);e==nil{t.Fatal("oversize input not refused")}
}
func TestUnconfirmedAndPartial(t *testing.T){
 a,b,d,l,c:=fixture();l[1].Confirmed=false
 r,e:=Compare(a,b,d,l,c);if e!=nil{t.Fatal(e)};if r.Rows[1].State!=Incomplete{t.Fatal("unconfirmed link treated as confirmed")}
 c[0].Scopes=[]string{"A02"};r,e=Compare(a,b,d,l,c);if e!=nil{t.Fatal(e)};if r.Rows[3].State!=Incomplete{t.Fatal("partial cabinet scope cleared")}
}

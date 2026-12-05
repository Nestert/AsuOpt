package main
import("net/http/httptest";"testing";"time")

func TestTimeValues(t *testing.T){
 a:=parseTime("2026-12-05 15:00:00.123 +00:00")
 b:=parseTime("2026-12-05T15:00:01.123Z")
 if a==nil||b==nil||iso(*a)!="2026-12-05T15:00:00.123Z"{t.Fatal("timestamp parse")}
 d:=elapsed(a,b);if d==nil||*d!=1000{t.Fatal("elapsed")}
 if elapsed(b,a)!=nil||elapsed(nil,b)!=nil{t.Fatal("negative or unknown elapsed")}
 if parseTime("not a date")!=nil{t.Fatal("invalid date")}
}
func TestPageParameters(t *testing.T){
 r:=httptest.NewRequest("GET","/api/documents/control-board-page?projectId=1&pageSize=50&mine=1",nil)
 p,e:=queryParams(r,3);if e!=nil||p.Project!=1||p.User!=3||p.Size!=50||p.Page!=1||p.Mine!=1{t.Fatalf("params %+v %v",p,e)}
 for _,q:=range []string{"projectId=1&pageSize=101","projectId=0","projectId=1&status=invalid","projectId=1&date=2026-02-30"}{
  if _,e:=queryParams(httptest.NewRequest("GET","/?"+q,nil),1);e==nil{t.Fatalf("accepted invalid %s",q)}
 }
 r=httptest.NewRequest("GET","/?projectId=1",nil);p,e=queryParams(r,1);if e!=nil||p.Date!=time.Now().UTC().Format("2006-01-02"){t.Fatal("default date")}
}

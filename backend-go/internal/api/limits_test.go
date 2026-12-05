package api
import("testing";"time")
func TestLimiterWindow(t *testing.T){
 l:=newLimiter(2,time.Minute);now:=time.Now()
 if ok,left,_:=l.allow("local",now);!ok||left!=1{t.Fatal("first")}
 if ok,left,_:=l.allow("local",now);!ok||left!=0{t.Fatal("second")}
 if ok,_,_:=l.allow("local",now);ok{t.Fatal("third must be limited")}
 if ok,_,_:=l.allow("other",now);!ok{t.Fatal("separate client")}
 if ok,left,_:=l.allow("local",now.Add(time.Minute));!ok||left!=1{t.Fatal("reset")}
}

package api

import (
 "net"
 "net/http"
 "strconv"
 "strings"
 "sync"
 "time"
)
type window struct{count int;until time.Time}
type limiter struct{mu sync.Mutex;clients map[string]window;limit int;period time.Duration}
func newLimiter(limit int,period time.Duration)*limiter{return &limiter{clients:map[string]window{},limit:limit,period:period}}
func(l *limiter) allow(key string,now time.Time)(bool,int,int){
 l.mu.Lock();defer l.mu.Unlock()
 w,ok:=l.clients[key]
 if !ok||!now.Before(w.until){
  if len(l.clients)>=10000{
   for k,v:=range l.clients{if !now.Before(v.until){delete(l.clients,k)}}
   if len(l.clients)>=10000&&!ok{return false,0,int(l.period.Seconds())}
  }
  w=window{until:now.Add(l.period)}
 }
 w.count++;l.clients[key]=w;left:=l.limit-w.count;if left<0{left=0}
 return w.count<=l.limit,left,int(w.until.Sub(now).Seconds())+1
}
func applyLimits(w http.ResponseWriter,r *http.Request,api,auth *limiter)bool{
 if !strings.HasPrefix(r.URL.Path,"/api/"){return true}
 host,_,e:=net.SplitHostPort(r.RemoteAddr);if e!=nil{host=r.RemoteAddr}
 now:=time.Now()
 allowed,left,reset:=api.allow(host,now);limit:=api.limit
 if allowed&&strings.HasPrefix(r.URL.Path,"/api/auth/"){allowed,left,reset=auth.allow(host,now);limit=auth.limit}
 w.Header().Set("RateLimit-Limit",strconv.Itoa(limit));w.Header().Set("RateLimit-Remaining",strconv.Itoa(left));w.Header().Set("RateLimit-Reset",strconv.Itoa(reset))
 if !allowed{w.Header().Set("Retry-After",strconv.Itoa(reset));writeError(w,&requestError{429,"RATE_LIMIT","Слишком много запросов"});return false};return true
}

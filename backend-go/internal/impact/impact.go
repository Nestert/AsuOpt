// Package impact calculates a read-only, evidence-based change preview.
package impact

import (
 "fmt"
 "sort"
 "strings"
)

type ObjectKey struct { Kind string `json:"kind"`; ID int64 `json:"id"` }
type Object struct { Key ObjectKey `json:"key"`; Fields map[string]string `json:"fields"` }
type Snapshot struct { ProjectID int64 `json:"projectId"`; ID string `json:"id"`; Objects []Object `json:"objects"` }
type Document struct { ID int64 `json:"id"`; VersionID int64 `json:"versionId"`; ProjectID int64 `json:"projectId"`; Title string `json:"title"` }
type Link struct { ID string `json:"id"`; ProjectID int64 `json:"projectId"`; DocumentID int64 `json:"documentId"`; VersionID int64 `json:"versionId"`; Object ObjectKey `json:"object"`; Field string `json:"field"`; Scope string `json:"scope"`; Evidence string `json:"evidence"`; Confirmed bool `json:"confirmed"` }
type Coverage struct { ProjectID int64 `json:"projectId"`; DocumentID int64 `json:"documentId"`; VersionID int64 `json:"versionId"`; Object ObjectKey `json:"object"`; Field string `json:"field"`; BeforeID string `json:"beforeId"`; AfterID string `json:"afterId"`; Scopes []string `json:"scopes"`; ExpectedLinkIDs []string `json:"expectedLinkIds"`; Complete bool `json:"complete"` }
type Change struct { Object ObjectKey `json:"object"`; Field string `json:"field"`; Before *string `json:"before"`; After *string `json:"after"`; Scopes []string `json:"scopes"` }
type State string
const ( Review State="review_required"; Incomplete State="verify_incomplete"; Clear State="not_affected_within_reviewed_scope" )
type Cause struct { Change Change `json:"change"`; Links []Link `json:"links"`; State State `json:"state"` }
type Row struct { Document Document `json:"document"`; State State `json:"state"`; Causes []Cause `json:"causes"` }
type Counts struct { Review int `json:"review"`; Incomplete int `json:"incomplete"`; Clear int `json:"clear"` }
type Result struct { Changes []Change `json:"changes"`; Rows []Row `json:"rows"`; Counts Counts `json:"counts"` }


const maxDocs=1000
const maxObjects=2000
const maxEvidence=20000
const maxChanges=1000
const maxCauses=25000

func validKey(k ObjectKey) bool {
 return k.ID>0&&(k.Kind=="device_reference"||k.Kind=="physical_instance"||k.Kind=="signal"||k.Kind=="signal_assignment")
}
func validField(f string) bool {
 switch f {case "tag","name","cabinet","range","quantity","type","voltage","connection","unit","manufacturer","article","system","scale","reference","signal":return true}
 return false
}
func nonblank(v string,n int)bool{return len(v)<=n&&strings.TrimSpace(v)!=""}
func indexObjects(s Snapshot)(map[ObjectKey]Object,error){
 if len(s.Objects)>maxObjects{return nil,fmt.Errorf("object scope too large")}
 out:=make(map[ObjectKey]Object,len(s.Objects))
 for _,o:=range s.Objects{
  if !validKey(o.Key){return nil,fmt.Errorf("invalid object identity")}
  if _,ok:=out[o.Key];ok{return nil,fmt.Errorf("duplicate object identity")}
  for f,v:=range o.Fields{if !validField(f)||len(v)>512{return nil,fmt.Errorf("unsupported object field")}}
  out[o.Key]=o
 }
 return out,nil
}
func sortedKeys(m map[string]bool)[]string{
 out:=make([]string,0,len(m));for k:=range m{out=append(out,k)};sort.Strings(out);return out
}
func pointer(v string)*string{return &v}
func value(m map[string]string, key string)*string{if v,ok:=m[key];ok{return pointer(v)};return nil}
func same(a,b *string)bool{return a==nil&&b==nil||a!=nil&&b!=nil&&*a==*b}
func scopes(field string,a,b *string)[]string{
 if field!="cabinet"{return []string{"object"}}
 set:=map[string]bool{}
 for _,p:=range []*string{a,b}{if p!=nil&&strings.TrimSpace(*p)!=""{set[*p]=true}}
 return sortedKeys(set)
}
func getChanges(a,b map[ObjectKey]Object)([]Change,error){
 keys:=map[ObjectKey]bool{};for k:=range a{keys[k]=true};for k:=range b{keys[k]=true}
 ordered:=make([]ObjectKey,0,len(keys));for k:=range keys{ordered=append(ordered,k)}
 sort.Slice(ordered,func(i,j int)bool{if ordered[i].Kind==ordered[j].Kind{return ordered[i].ID<ordered[j].ID};return ordered[i].Kind<ordered[j].Kind})
 out:=[]Change{}
 for _,k:=range ordered {
  x,ax:=a[k];y,by:=b[k]
  if !ax||!by {
   var av,bv *string
   if ax{av=pointer("present")};if by{bv=pointer("present")}
   out=append(out,Change{k,"presence",av,bv,[]string{"object"}})
  }else{
   fields:=map[string]bool{};for f:=range x.Fields{fields[f]=true};for f:=range y.Fields{fields[f]=true}
   for _,f:=range sortedKeys(fields){av,bv:=value(x.Fields,f),value(y.Fields,f);if !same(av,bv){out=append(out,Change{k,f,av,bv,scopes(f,av,bv)})}}
  }
  if len(out)>maxChanges{return nil,fmt.Errorf("change scope too large")}
 }
 return out,nil
}
type docObject struct{doc int64; object ObjectKey}
type coverageKey struct{doc int64; object ObjectKey; field string}
func contains(v []string,s string)bool{for _,x:=range v{if x==s{return true}};return false}
func relevant(l Link,c Change)bool{return c.Field=="presence"||l.Field==c.Field&&contains(c.Scopes,l.Scope)}
func canClear(d Document,c Change,cs []Coverage,ls []Link,a,b Snapshot)bool{
 if d.VersionID<=0||len(c.Scopes)==0{return false}
 if c.Field=="cabinet"&&(c.Before==nil||c.After==nil||strings.TrimSpace(*c.Before)==""||strings.TrimSpace(*c.After)==""){return false}
 var found *Coverage
 for _,v:=range cs{
  if v.VersionID!=d.VersionID||v.BeforeID!=a.ID||v.AfterID!=b.ID{continue}
  if found!=nil{return false} // conflicting or duplicate independent reviews
  copy:=v;found=&copy
 }
 if found==nil||!found.Complete{return false}
 for _,s:=range c.Scopes{if !contains(found.Scopes,s){return false}}
 for _,id:=range found.ExpectedLinkIDs {
  matched:=false
  for _,l:=range ls{if l.ID==id&&l.Confirmed&&l.VersionID==d.VersionID&&relevant(l,c){matched=true;break}}
  if !matched{return false}
 }
 return true
}
func Compare(a,b Snapshot,docs []Document,links []Link,coverage []Coverage)(Result,error){
 empty:=Result{Changes:[]Change{},Rows:[]Row{}}
 if a.ProjectID<=0||a.ProjectID!=b.ProjectID||!nonblank(a.ID,128)||!nonblank(b.ID,128)||a.ID==b.ID{return empty,fmt.Errorf("snapshots must be distinct and belong to one project")}
 if len(docs)>maxDocs||len(links)>maxEvidence||len(coverage)>maxEvidence{return empty,fmt.Errorf("document or evidence scope too large")}
 ai,err:=indexObjects(a);if err!=nil{return empty,err};bi,err:=indexObjects(b);if err!=nil{return empty,err}
 changes,err:=getChanges(ai,bi);if err!=nil{return empty,err}
 if len(changes)*len(docs)>maxCauses{return empty,fmt.Errorf("impact scope too large; choose a smaller reviewed scope")}
 dmap:=map[int64]Document{};ordered:=append([]Document(nil),docs...)
 for _,d:=range docs{
  if d.ProjectID!=a.ProjectID||d.ID<=0||d.VersionID<0||!nonblank(d.Title,512){return empty,fmt.Errorf("invalid document identity")}
  if _,ok:=dmap[d.ID];ok{return empty,fmt.Errorf("duplicate document")}
  dmap[d.ID]=d
 }
 sort.Slice(ordered,func(i,j int)bool{return ordered[i].ID<ordered[j].ID})
 lmap:=map[docObject][]Link{};seen:=map[string]bool{}
 for _,l:=range links{
  if _,ok:=dmap[l.DocumentID];!ok||l.ProjectID!=a.ProjectID||l.VersionID<=0||!validKey(l.Object)||!nonblank(l.ID,128)||!nonblank(l.Scope,512)||!(validField(l.Field)||l.Field=="presence")||len(l.Evidence)>512||l.Confirmed&&!nonblank(l.Evidence,512){return empty,fmt.Errorf("invalid evidence")}
  if seen[l.ID]{return empty,fmt.Errorf("duplicate evidence identity")};seen[l.ID]=true
  key:=docObject{l.DocumentID,l.Object};lmap[key]=append(lmap[key],l)
 }
 for k,v:=range lmap{sort.Slice(v,func(i,j int)bool{return v[i].ID<v[j].ID});lmap[k]=v}
 cmap:=map[coverageKey][]Coverage{}
 for _,c:=range coverage{
  if _,ok:=dmap[c.DocumentID];!ok||c.ProjectID!=a.ProjectID||c.VersionID<=0||!validKey(c.Object)||!(validField(c.Field)||c.Field=="presence")||!nonblank(c.BeforeID,128)||!nonblank(c.AfterID,128)||len(c.Scopes)>32||len(c.ExpectedLinkIDs)>128{return empty,fmt.Errorf("invalid coverage")}
  for _,v:=range c.Scopes{if !nonblank(v,512){return empty,fmt.Errorf("invalid coverage scope")}}
  for _,v:=range c.ExpectedLinkIDs{if !nonblank(v,128){return empty,fmt.Errorf("invalid expected evidence")}}
  key:=coverageKey{c.DocumentID,c.Object,c.Field};cmap[key]=append(cmap[key],c)
 }
 result:=Result{Changes:changes,Rows:[]Row{}}
 if len(changes)==0{return result,nil}
 for _,d:=range ordered {
  row:=Row{Document:d,State:Clear,Causes:[]Cause{}}
  for _,c:=range changes{
   ls:=lmap[docObject{d.ID,c.Object}]
   cause:=Cause{Change:c,Links:[]Link{},State:Incomplete}
   for _,l:=range ls{if relevant(l,c){cause.Links=append(cause.Links,l);if l.VersionID==d.VersionID&&l.Confirmed{cause.State=Review}}}
   if cause.State!=Review&&len(cause.Links)==0&&canClear(d,c,cmap[coverageKey{d.ID,c.Object,c.Field}],ls,a,b){cause.State=Clear}
   if cause.State==Review{row.State=Review}else if cause.State==Incomplete&&row.State!=Review{row.State=Incomplete}
   row.Causes=append(row.Causes,cause)
  }
  switch row.State{case Review:result.Counts.Review++;case Incomplete:result.Counts.Incomplete++;case Clear:result.Counts.Clear++}
  result.Rows=append(result.Rows,row)
 }
 return result,nil
}

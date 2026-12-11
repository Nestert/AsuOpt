package impact

import (
 "context"
 "crypto/sha256"
 "database/sql"
 "encoding/json"
 "errors"
 "fmt"
 "sort"
)

var (
 ErrProjectNotFound=errors.New("project not found")
 ErrScopeTooLarge=errors.New("snapshot scope too large")
 ErrAmbiguous=errors.New("registry identity or fields are inconclusive")
)

// ReadProjectSnapshot captures the existing project registry in one read-only
// transaction. IDs from separate tables remain separate objects. It never
// guesses a physical instance from a reference name or includes global totals.
func ReadProjectSnapshot(ctx context.Context, db *sql.DB, project int64)(Snapshot,error){
 if project<=0{return Snapshot{},ErrProjectNotFound}
 tx,e:=db.BeginTx(ctx,&sql.TxOptions{ReadOnly:true});if e!=nil{return Snapshot{},e};defer tx.Rollback()
 out,e:=readProjectSnapshotTx(ctx,tx,project);if e!=nil{return Snapshot{},e}
 if e=tx.Commit();e!=nil{return Snapshot{},e};return out,nil
}
func readProjectSnapshotTx(ctx context.Context,tx *sql.Tx,project int64)(Snapshot,error){
 var present int
 var e error
 if e=tx.QueryRowContext(ctx,"SELECT EXISTS(SELECT 1 FROM projects WHERE id=?)",project).Scan(&present);e!=nil{return Snapshot{},e}
 if present==0{return Snapshot{},ErrProjectNotFound}
 out:=Snapshot{ProjectID:project,Objects:[]Object{}}
 seen:=map[ObjectKey]bool{}
 // All statements below are fixed projections; a bounded combined scope is
 // checked before returning the first page, never silently truncated.
 add:=func(kind,query string,names []string)error{
  rows,e:=tx.QueryContext(ctx,query,project,maxObjects+1);if e!=nil{return e};defer rows.Close()
  for rows.Next(){
   if len(out.Objects)>=maxObjects{return ErrScopeTooLarge}
   var id int64;vals:=make([]sql.NullString,len(names));args:=[]any{&id}
   for i:=range vals{args=append(args,&vals[i])}
   if e=rows.Scan(args...);e!=nil{return e}
   key:=ObjectKey{Kind:kind,ID:id};if !validKey(key)||seen[key]{return ErrAmbiguous};seen[key]=true
   fields:=map[string]string{};for i,v:=range vals{if v.Valid{if len(v.String)>512{return ErrAmbiguous};fields[names[i]]=v.String}}
   out.Objects=append(out.Objects,Object{Key:key,Fields:fields})
  }
  return rows.Err()
 }
 e=add("physical_instance","SELECT id,deviceDesignation,deviceType,cabinetName,systemCode FROM devices WHERE project_id=? ORDER BY id LIMIT ?",[]string{"tag","type","cabinet","system"});if e!=nil{return Snapshot{},e}
 e=add("device_reference","SELECT r.id,r.posDesignation,r.deviceType,r.systemCode,k.measuringLimits,k.scale,k.measureUnit,k.manufacturer,k.article,k.controlPoints FROM device_references r LEFT JOIN kips k ON k.deviceReferenceId=r.id WHERE r.project_id=? ORDER BY r.id,k.id LIMIT ?",[]string{"tag","type","system","range","scale","unit","manufacturer","article","quantity"});if e!=nil{return Snapshot{},e}
 var broken int
 e=tx.QueryRowContext(ctx,"SELECT EXISTS(SELECT 1 FROM device_signals ds JOIN device_references r ON r.id=ds.deviceId LEFT JOIN signals s ON s.id=ds.signalId WHERE r.project_id=? AND s.id IS NULL)",project).Scan(&broken);if e!=nil{return Snapshot{},e};if broken!=0{return Snapshot{},ErrAmbiguous}
 e=add("signal","SELECT s.id,s.name,s.type,s.connectionType,s.voltage FROM signals s WHERE EXISTS(SELECT 1 FROM device_signals ds JOIN device_references r ON r.id=ds.deviceId WHERE r.project_id=? AND ds.signalId=s.id) ORDER BY s.id LIMIT ?",[]string{"name","type","connection","voltage"});if e!=nil{return Snapshot{},e}
 e=add("signal_assignment","SELECT ds.id,ds.deviceId,ds.signalId,ds.count FROM device_signals ds JOIN device_references r ON r.id=ds.deviceId WHERE r.project_id=? ORDER BY ds.id LIMIT ?",[]string{"reference","signal","quantity"});if e!=nil{return Snapshot{},e}
 sort.Slice(out.Objects,func(i,j int)bool{a,b:=out.Objects[i].Key,out.Objects[j].Key;if a.Kind==b.Kind{return a.ID<b.ID};return a.Kind<b.Kind})
 if _,e=indexObjects(out);e!=nil{return Snapshot{},ErrAmbiguous}
 out.ID,e=snapshotID(out);if e!=nil{return Snapshot{},e};return out,nil
}
// Versioned content identity, independent of input order or capture time.
// This is an integrity check, not a signature of the historical source.
func snapshotID(s Snapshot)(string,error){
 if s.ProjectID<=0{return "",ErrProjectNotFound}
 if _,e:=indexObjects(s);e!=nil{return "",e}
 objs:=append([]Object{},s.Objects...)
 sort.Slice(objs,func(i,j int)bool{a,b:=objs[i].Key,objs[j].Key;if a.Kind==b.Kind{return a.ID<b.ID};return a.Kind<b.Kind})
 raw,e:=json.Marshal(struct{Schema int;Project int64;Objects []Object}{1,s.ProjectID,objs});if e!=nil{return "",e}
 return fmt.Sprintf("sha256:%x",sha256.Sum256(raw)),nil
}

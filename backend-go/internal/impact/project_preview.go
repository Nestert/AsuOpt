package impact

import(
 "context"
 "database/sql"
 "errors"
)

var (
 ErrInvalidBaseline=errors.New("invalid baseline snapshot")
 ErrInvalidLinks=errors.New("invalid manual evidence")
)

type ProjectPreview struct{
 BaselineID string `json:"baselineId"`
 CurrentID string `json:"currentId"`
 Identical bool `json:"identical"`
 Result Result `json:"result"`
}

// ReadProjectPreview compares a user-provided baseline with a consistent current
// project read. Manual links are supplied by the caller and never persisted.
// No independent coverage is available here; negative claims cannot be made.
func ReadProjectPreview(ctx context.Context,db *sql.DB,project int64,baseline Snapshot,links []Link)(ProjectPreview,error){
 var out ProjectPreview
 if project<=0||baseline.ProjectID!=project||len(baseline.Objects)>maxObjects{return out,ErrInvalidBaseline}
 id,e:=snapshotID(baseline);if e!=nil||id!=baseline.ID{return out,ErrInvalidBaseline}
 if len(links)>200{return out,ErrScopeTooLarge}
 tx,e:=db.BeginTx(ctx,&sql.TxOptions{ReadOnly:true});if e!=nil{return out,e};defer tx.Rollback()
 current,e:=readProjectSnapshotTx(ctx,tx,project);if e!=nil{return out,e}
 out.BaselineID=baseline.ID;out.CurrentID=current.ID;out.Identical=baseline.ID==current.ID
 out.Result=Result{Changes:[]Change{},Rows:[]Row{}}
 if out.Identical {
  if e=tx.Commit();e!=nil{return ProjectPreview{},e};return out,nil
 }
 ai,_:=indexObjects(baseline);bi,_:=indexObjects(current)
 changes,e:=getChanges(ai,bi);if e!=nil{return ProjectPreview{},ErrScopeTooLarge}
 rows,e:=tx.QueryContext(ctx,"SELECT d.id,d.name,COALESCE((SELECT v.id FROM document_versions v WHERE v.document_id=d.id ORDER BY v.version_number DESC,v.id DESC LIMIT 1),0) FROM documents d WHERE d.project_id=? ORDER BY d.id LIMIT ?",project,maxDocs+1);if e!=nil{return ProjectPreview{},e}
 docs:=[]Document{};bydoc:=map[int64]bool{}
 for rows.Next(){
  if len(docs)>=maxDocs{rows.Close();return ProjectPreview{},ErrScopeTooLarge}
  var d Document;d.ProjectID=project
  if e=rows.Scan(&d.ID,&d.Title,&d.VersionID);e!=nil{rows.Close();return ProjectPreview{},e}
  docs=append(docs,d);bydoc[d.ID]=true
 }
 e=rows.Err();rows.Close();if e!=nil{return ProjectPreview{},e}
 if len(changes)*len(docs)>maxCauses{return ProjectPreview{},ErrScopeTooLarge}
 seen:=map[string]bool{}
 for _,l:=range links{
  if l.ProjectID!=project||!bydoc[l.DocumentID]||l.VersionID<=0||seen[l.ID]{return ProjectPreview{},ErrInvalidLinks}
  seen[l.ID]=true
  if _,a:=ai[l.Object];!a{if _,b:=bi[l.Object];!b{return ProjectPreview{},ErrInvalidLinks}}
  var present int
  if e=tx.QueryRowContext(ctx,"SELECT EXISTS(SELECT 1 FROM document_versions v JOIN documents d ON d.id=v.document_id WHERE v.id=? AND d.id=? AND d.project_id=?)",l.VersionID,l.DocumentID,project).Scan(&present);e!=nil{return ProjectPreview{},e}
  if present!=1{return ProjectPreview{},ErrInvalidLinks}
 }
 out.Result,e=Compare(baseline,current,docs,links,nil);if e!=nil{return ProjectPreview{},ErrInvalidLinks}
 if e=tx.Commit();e!=nil{return ProjectPreview{},e};return out,nil
}

package api

import (
 "bytes"
 "context"
 "database/sql"
 "encoding/json"
 "errors"
 "net/http"
 "os"
 "os/exec"
 "path/filepath"
 "strconv"
 "strings"
 "time"
 "unicode/utf8"

 "github.com/Nestert/AsuOpt/backend-go/internal/auth"
)
func(s Server) pdfVersion(w http.ResponseWriter,r *http.Request)(version,int,bool){
 var v version;page,e:=routeID(r,"page");if e!=nil{writeError(w,bad("INVALID_PAGE","Укажите номер страницы"));return v,0,false}
 id,e:=routeID(r,"id");if e!=nil{writeError(w,missing("Версия не найдена"));return v,0,false}
 vid,e:=routeID(r,"versionId");if e!=nil{writeError(w,missing("Версия не найдена"));return v,0,false}
 e=v.scan(s.DB.QueryRowContext(r.Context(),"SELECT "+versionColumns+" FROM document_versions WHERE document_id=? AND id=?",id,vid))
 if errors.Is(e,sql.ErrNoRows){writeError(w,missing("Версия не найдена"));return v,0,false};if e!=nil{writeError(w,internal());return v,0,false}
 if !strings.HasSuffix(strings.ToLower(v.filename),".pdf"){writeError(w,bad("NOT_PDF","Документ не является PDF"));return v,0,false}
 return v,page,true
}
func inside(root,file string)bool{rel,e:=filepath.Rel(root,file);return e==nil&&rel!="."&&rel!=".."&&!strings.HasPrefix(rel,".."+string(filepath.Separator))&&!filepath.IsAbs(rel)}
func(s Server) renderPDF(ctx context.Context,v version,page,zoom int)([]byte,int,*requestError){
 root:=filepath.Join(s.FixtureRoot,"uploads","documents");file:=filepath.Join(s.FixtureRoot,v.storage)
 if !inside(root,file){return nil,0,&requestError{404,"FILE_NOT_FOUND","Файл не найден"}}
 resolvedRoot,e:=filepath.EvalSymlinks(root);if e!=nil{return nil,0,&requestError{422,"PDF_PREVIEW_FAILED","Не удалось открыть страницу PDF. Проверьте файл и PyMuPDF на сервере."}}
 resolvedFile,e:=filepath.EvalSymlinks(file);if e!=nil{return nil,0,&requestError{422,"PDF_PREVIEW_FAILED","Не удалось открыть страницу PDF. Проверьте файл и PyMuPDF на сервере."}}
 if !inside(resolvedRoot,resolvedFile){return nil,0,&requestError{404,"FILE_NOT_FOUND","Файл не найден"}}
 fail:=&requestError{422,"PDF_PREVIEW_FAILED","Не удалось открыть страницу PDF. Проверьте файл и PyMuPDF на сервере."}
 if s.PDFWorker==""{return nil,0,fail}
 dir,e:=os.MkdirTemp("","asuopt-go-preview-");if e!=nil{return nil,0,fail};defer os.RemoveAll(dir)
 png:=filepath.Join(dir,"page.png")
 deadline,cancel:=context.WithTimeout(ctx,30*time.Second);defer cancel()
 cmd:=exec.CommandContext(deadline,"python3",s.PDFWorker,resolvedFile,strconv.Itoa(page),png,strconv.Itoa(zoom))
 var stdout bytes.Buffer;cmd.Stdout=&stdout
 if e=cmd.Run();e!=nil{return nil,0,fail}
 if stdout.Len()>32000{return nil,0,fail}
 pages,e:=strconv.Atoi(strings.TrimSpace(stdout.String()));if e!=nil||pages<page{return nil,0,fail}
 info,e:=os.Stat(png);if e!=nil||info.Size()>100<<20{return nil,0,fail}
 image,e:=os.ReadFile(png);if e!=nil{return nil,0,fail}
 return image,pages,nil
}
func(s Server) previewPage(w http.ResponseWriter,r *http.Request,_ auth.User){
 v,page,ok:=s.pdfVersion(w,r);if !ok{return}
 zoom:=100;if val:=r.URL.Query().Get("zoom");val!=""{n,e:=strconv.Atoi(val);if e!=nil{zoom=0}else{zoom=n}}
 if zoom!=100&&zoom!=150&&zoom!=200&&zoom!=250&&zoom!=300{writeError(w,bad("INVALID_ZOOM","Недопустимый масштаб PDF"));return}
 image,pages,e:=s.renderPDF(r.Context(),v,page,zoom);if e!=nil{writeError(w,e);return}
 w.Header().Set("X-PDF-Pages",strconv.Itoa(pages));w.Header().Set("Access-Control-Expose-Headers","X-PDF-Pages");w.Header().Set("Cache-Control","no-store");w.Header().Set("Content-Type","image/png");w.WriteHeader(200);_,_=w.Write(image)
}
func mayAnnotate(r map[string]any,u int)bool{
 if r==nil||r["status"]!="in_review"{return false}
 var reviewers []int;var decisions []ReviewDecision
 if json.Unmarshal(r["reviewerIds"].(json.RawMessage),&reviewers)!=nil||json.Unmarshal(r["decisions"].(json.RawMessage),&decisions)!=nil||!containsID(reviewers,u){return false}
 for _,d:=range decisions{if d.ReviewerID==u{return false}};return true
}
type annotationPoint struct{X float64 `json:"x"`;Y float64 `json:"y"`}
func validPoints(raw json.RawMessage,shape string)([]annotationPoint,bool){
 var points []map[string]json.RawMessage;if json.Unmarshal(raw,&points)!=nil||len(points)<2||len(points)>500||(shape=="rectangle"&&len(points)!=2){return nil,false}
 out:=[]annotationPoint{};for _,p:=range points{
  if len(p)!=2||p["x"]==nil||p["y"]==nil||string(p["x"])=="null"||string(p["y"])=="null"{return nil,false}
  var x,y float64;if json.Unmarshal(p["x"],&x)!=nil||json.Unmarshal(p["y"],&y)!=nil||x<0||x>1||y<0||y>1{return nil,false};out=append(out,annotationPoint{x,y})
 };return out,true
}
func(s Server) createAnnotation(w http.ResponseWriter,r *http.Request,u auth.User){
 if !s.allowWrite(w){return};v,page,ok:=s.pdfVersion(w,r);if !ok{return}
 b,valid:=strictBody(w,r,"shape","points","comment");shape,sOK:=projectString(b["shape"],1,20,false);comment,cOK:=projectString(b["comment"],1,2000,true)
 points,pOK:=validPoints(b["points"],shape)
 if !valid||!sOK||!cOK||!pOK||(shape!="rectangle"&&shape!="stroke"){writeError(w,bad("INVALID_ANNOTATION","Проверьте координаты и комментарий"));return}
 review,e:=s.review(r.Context(),v.id);if e!=nil{writeError(w,internal());return}
 if !mayAnnotate(review,u.ID){reviewError(w,403,"FORBIDDEN","Пометки доступны назначенному проверяющему до решения");return}
 if _,_,err:=s.renderPDF(r.Context(),v,page,100);err!=nil{writeError(w,err);return}
 tx,e:=s.DB.BeginTx(r.Context(),nil);if e!=nil{writeError(w,internal());return};defer tx.Rollback()
 current,e:=queryReview(r.Context(),tx,v.id);if e!=nil{writeError(w,internal());return}
 if !mayAnnotate(current,u.ID){reviewError(w,409,"REVIEW_CLOSED","Проверка закрыта");return}
 now:=nowSQL();res,e:=tx.ExecContext(r.Context(),"INSERT INTO document_annotations(version_id,page,shape,points,comment,author_id,created_at) VALUES(?,?,?,?,?,?,?)",v.id,page,shape,encodeJSON(points),comment,u.ID,now)
 if e!=nil{writeError(w,internal());return};id,e:=res.LastInsertId();if e!=nil{writeError(w,internal());return}
 if tx.Commit()!=nil{writeError(w,internal());return}
 writeJSON(w,201,map[string]any{"id":id,"versionId":v.id,"page":page,"shape":shape,"points":points,"comment":comment,"authorId":u.ID,"createdAt":isoTime(sql.NullString{String:now,Valid:true})})
}
func(s Server) proposeCorrection(w http.ResponseWriter,r *http.Request,u auth.User){
 if !s.allowWrite(w){return};ctx,ok:=s.remarkContext(w,r);if !ok{return}
 b,valid:=strictBody(w,r,"versionId","page","comment");var versionID,page int
 vErr:=json.Unmarshal(b["versionId"],&versionID);pErr:=json.Unmarshal(b["page"],&page);comment,cOK:=projectString(b["comment"],1,2000,true)
 if !valid||vErr!=nil||pErr!=nil||versionID<=0||page<=0||!cOK||utf8.RuneCountInString(comment)>2000{writeError(w,bad("INVALID_CORRECTION","Укажите новую версию, лист и описание исправления"));return}
 old,e:=s.remark(r.Context(),ctx.Annotation);if e!=nil{writeError(w,internal());return}
 if old==nil||old["assigneeId"]!=u.ID{reviewError(w,403,"FORBIDDEN","Исправление передаёт ответственный исполнитель");return}
 if old["status"]!="open"{reviewError(w,409,"REMARK_STATE","Замечание не открыто");return}
 var target version;e=target.scan(s.DB.QueryRowContext(r.Context(),"SELECT "+versionColumns+" FROM document_versions WHERE id=? AND document_id=?",versionID,ctx.Doc.id))
 if errors.Is(e,sql.ErrNoRows)||e==nil&&(target.number<=ctx.VersionNumber||!strings.HasSuffix(strings.ToLower(target.filename),".pdf")){writeError(w,bad("INVALID_CORRECTION_VERSION","Выберите более новую PDF-версию этого документа"));return}
 if e!=nil{writeError(w,internal());return}
 if _,_,err:=s.renderPDF(r.Context(),target,page,100);err!=nil{writeError(w,err);return}
 tx,e:=s.DB.BeginTx(r.Context(),nil);if e!=nil{writeError(w,internal());return};defer tx.Rollback()
 current,e:=queryRemark(r.Context(),tx,ctx.Annotation);if e!=nil{writeError(w,internal());return}
 if current==nil||current["assigneeId"]!=u.ID||current["status"]!="open"{reviewError(w,409,"REMARK_STATE","Состояние замечания изменилось");return}
 history,e:=remarkHistory(current,map[string]any{"action":"correction_proposed","actorId":u.ID,"at":nowEvent(),"correctionVersionId":versionID,"correctionPage":page,"comment":comment});if e!=nil{writeError(w,internal());return}
 _,e=tx.ExecContext(r.Context(),"UPDATE document_remarks SET status='awaiting_verification',correction_version_id=?,correction_page=?,correction_comment=?,history=?,updated_at=? WHERE annotation_id=?",versionID,page,comment,history,nowSQL(),ctx.Annotation)
 if e!=nil{writeError(w,internal());return};result,e:=queryRemark(r.Context(),tx,ctx.Annotation);if e!=nil{writeError(w,internal());return};if tx.Commit()!=nil{writeError(w,internal());return};writeJSON(w,200,result)
}

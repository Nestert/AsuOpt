package api

import (
 "crypto/rand"
 "database/sql"
 "encoding/hex"
 "encoding/json"
 "errors"
 "fmt"
 "net/http"
 "strconv"
 "strings"
 "time"

 "github.com/Nestert/AsuOpt/backend-go/internal/auth"
 "github.com/Nestert/AsuOpt/backend-go/internal/board"
)

type Server struct { Pilot,Edit bool; Unresolved int; DB *sql.DB; Secret []byte; WriteFixture bool; FixtureRoot, PDFWorker string; ComparisonJobs *ComparisonJobs }
type requestError struct{ Status int; Code,Message string }
func bad(code,msg string)*requestError{return &requestError{400,code,msg}}
func missing(msg string)*requestError{return &requestError{404,"NOT_FOUND",msg}}
func internal()*requestError{return &requestError{500,"INTERNAL_SERVER_ERROR","Внутренняя ошибка сервера"}}
func idValue(s string, fallback,max int)(int,error){
 if s==""{return fallback,nil};n,e:=strconv.Atoi(s);if e!=nil||n<1||n>max{return 0,fmt.Errorf("invalid id")};return n,nil
}
func writeJSON(w http.ResponseWriter,status int,data any){
 w.Header().Set("Content-Type","application/json; charset=utf-8");w.WriteHeader(status);enc:=json.NewEncoder(w);enc.SetEscapeHTML(false);_ =enc.Encode(data)
}
func writeError(w http.ResponseWriter,e *requestError){
 writeJSON(w,e.Status,map[string]any{"error":map[string]any{"code":e.Code,"message":e.Message,"requestId":w.Header().Get("X-Request-ID")},"message":e.Message})
}
func (s Server) Handler()http.Handler{
 mux:=http.NewServeMux()
 apiLimiter:=newLimiter(1000,15*time.Minute);authLimiter:=newLimiter(50,15*time.Minute)
 wrap:=func(h func(http.ResponseWriter,*http.Request,auth.User))http.HandlerFunc{
  return func(w http.ResponseWriter,r *http.Request){
   u,e:=auth.Authenticate(r.Context(),s.DB,r.Header.Get("Authorization"),s.Secret)
   if e!=nil{
    switch {case errors.Is(e,auth.ErrInvalid):writeError(w,&requestError{401,"INVALID_TOKEN","Неверный токен авторизации"})
    case errors.Is(e,auth.ErrUnauthorized):writeError(w,&requestError{401,"UNAUTHORIZED","Требуется авторизация"})
    default:writeError(w,internal())};return
   }
   if s.Pilot && strings.HasPrefix(r.URL.Path,"/api/documents/") && r.PathValue("id")!=""{
    if !s.checkDocumentProject(w,r){return}
   }
   h(w,r,u)
  }
 }
 if s.Pilot {
  mux.HandleFunc("GET /api/documents/{id}/versions/{versionId}/tag-search",wrap(s.pdfTagSearch(make(chan struct{},2))))
  mux.HandleFunc("GET /api/runtime",func(w http.ResponseWriter,r *http.Request){
   writeJSON(w,200,record{"backend":"go","schema":12,"writable":s.Edit})
  })
  for pattern,op:=range map[string]operation{
   "POST /import":(*workspace).importCSV,
   "GET /import/schema":(*workspace).importSchema,"GET /import/template":(*workspace).importTemplate,
   "GET /import/books/export":(*workspace).exportBook,
   "GET /import/books":(*workspace).importBooks,"POST /import/books":(*workspace).importBooks,
   "GET /signals":(*workspace).projectSignals,"POST /signals":(*workspace).createProjectSignal,
   "PUT /signals/{id}":(*workspace).updateProjectSignal,"DELETE /signals/{id}":(*workspace).deleteProjectSignal,
   "GET /signals/export":(*workspace).exportProjectSignals,
   "GET /questionnaire":(*workspace).questionnaire,"PUT /batch":(*workspace).batch,

   "GET /documents/{id}/devices":(*workspace).linkedDevices,
   "GET /pdf-audit/{versionId}":(*workspace).pdfAudit,"POST /pdf-audit/{versionId}/confirm":(*workspace).confirmPdfAudit,
   "GET /requirements":(*workspace).norms,"PUT /requirements":(*workspace).setNorm,
   "GET /lines":(*workspace).lines,"GET /impact":(*workspace).releaseImpact,
   "GET /exchange":(*workspace).exchange,
   "GET /loops":(*workspace).loops, "PUT /loops":(*workspace).saveLoop,
   "GET /loops/passport":(*workspace).loopPassport,
   "GET /quality":(*workspace).preview,"GET /tasks":(*workspace).tasks,"POST /copy":(*workspace).copyProject,
   "GET /issues":(*workspace).issues,"POST /issues":(*workspace).issue,
   "GET /issues/{number}":(*workspace).download,"GET /issues/{number}/compare":(*workspace).compare,
   "GET /devices":(*workspace).devices, "GET /devices/{id}":(*workspace).card,
   "POST /devices":(*workspace).save,"PUT /devices/{id}":(*workspace).save,
   "GET /export":(*workspace).export,"GET /catalog":(*workspace).catalog,
  }{
   method,path,_:=strings.Cut(pattern," ")
   mux.HandleFunc(method+" /api/v2/projects/{project}"+path,wrap(s.endpoint(op)))
  }
  mux.HandleFunc("GET /api/pilot",wrap(func(w http.ResponseWriter,r *http.Request,u auth.User){writeJSON(w,200,map[string]any{"writable":s.Edit,"unresolved":s.Unresolved,"pdfTagSearch":s.PDFWorker!=""})}))
 }
 mux.HandleFunc("POST /api/auth/register",s.register)
 mux.HandleFunc("POST /api/auth/login",s.login)
 mux.HandleFunc("GET /api/exports/excel",wrap(s.exportDevices))
 mux.HandleFunc("POST /api/exports/signals",wrap(s.exportSignalsExcel))
 mux.HandleFunc("POST /api/exports/signals/pdf",wrap(s.exportSignalsPDF))
 mux.HandleFunc("POST /api/exports/questionnaire",wrap(s.exportQuestionnaire))
 mux.HandleFunc("GET /api/database/tables",wrap(s.databaseTables))
 mux.HandleFunc("GET /api/import/stats",wrap(s.importStats))
 mux.HandleFunc("POST /api/import/analyze",wrap(s.analyzeImport))
 mux.HandleFunc("POST /api/import/signal-categories",wrap(s.importSignalCategories))
 mux.HandleFunc("POST /api/import/kip",wrap(s.importKip))
 mux.HandleFunc("POST /api/import/zra",wrap(s.importZra))
 mux.HandleFunc("POST /api/import/temp",wrap(s.importFromTemp))
 mux.HandleFunc("POST /api/import/assign-signals/{deviceType}",wrap(s.importAssignByType))
 mux.HandleFunc("POST /api/import/assign-signals-all",wrap(s.importAssignAll))
 mux.HandleFunc("GET /api/projects",wrap(s.projects))
 mux.HandleFunc("POST /api/projects",wrap(s.createProject))
 mux.HandleFunc("PUT /api/projects/{id}",wrap(s.updateProject))
 mux.HandleFunc("DELETE /api/projects/{id}",wrap(s.deleteProject))
 mux.HandleFunc("POST /api/projects/{id}/copy",wrap(s.copyProject))
 mux.HandleFunc("GET /api/projects/{id}/export",wrap(s.exportProject))
 mux.HandleFunc("GET /api/projects/{id}",wrap(s.projectDetail))
 mux.HandleFunc("GET /api/projects/{id}/stats",wrap(s.projectStats))
 mux.HandleFunc("GET /api/projects/{id}/impact-snapshot",wrap(s.impactSnapshot))
 mux.HandleFunc("POST /api/projects/{id}/impact-preview",wrap(s.impactPreview))
 mux.HandleFunc("GET /api/impact/capabilities",wrap(func(w http.ResponseWriter,_ *http.Request,_ auth.User){writeJSON(w,200,map[string]any{"preview":true,"schema":1})}))
 mux.HandleFunc("GET /api/auth/me",wrap(func(w http.ResponseWriter,_ *http.Request,u auth.User){writeJSON(w,200,u)}))
 mux.HandleFunc("POST /api/auth/logout",wrap(func(w http.ResponseWriter,_ *http.Request,_ auth.User){writeJSON(w,200,map[string]string{"message":"Выход выполнен успешно"})}))
 mux.HandleFunc("GET /api/device-type-signals/unique-device-types",wrap(s.uniqueDeviceTypes))
 mux.HandleFunc("GET /api/device-type-signals/unique-device-types-reference",wrap(s.uniqueReferenceDeviceTypes))
 mux.HandleFunc("GET /api/device-type-signals/summary",wrap(s.deviceTypeSignalSummary))
 mux.HandleFunc("GET /api/signals",wrap(s.listSignals))
 mux.HandleFunc("GET /api/signals/type/{type}",wrap(s.signalsByType))
 mux.HandleFunc("GET /api/signals/summary",wrap(s.signalSummary))
 mux.HandleFunc("GET /api/signals/device/{deviceId}",wrap(s.deviceSignals))
 mux.HandleFunc("POST /api/signals",wrap(s.createSignal))
 mux.HandleFunc("POST /api/signals/assign",wrap(s.assignSignal))
 mux.HandleFunc("DELETE /api/signals/device/{deviceId}/signal/{signalId}",wrap(s.removeSignal))
 mux.HandleFunc("PUT /api/signals/{id}",wrap(s.updateSignal))
 mux.HandleFunc("DELETE /api/signals/{id}",wrap(s.deleteSignal))
 mux.HandleFunc("DELETE /api/signals/clear",wrap(s.clearSignals))
 mux.HandleFunc("POST /api/device-references",wrap(s.createReference))
 mux.HandleFunc("PUT /api/device-references/{id}",wrap(s.updateReference))
 mux.HandleFunc("DELETE /api/device-references/{id}",wrap(s.deleteReference))
 mux.HandleFunc("GET /api/kip",wrap(s.listKip))
 mux.HandleFunc("GET /api/kip/{id}",wrap(s.getKip))
 mux.HandleFunc("PUT /api/kip/{id}",wrap(s.updateKip))
 mux.HandleFunc("GET /api/zra",wrap(s.listZra))
 mux.HandleFunc("GET /api/zra/{id}",wrap(s.getZra))
 mux.HandleFunc("PUT /api/zra/{id}",wrap(s.updateZra))
 mux.HandleFunc("GET /api/device-references",wrap(s.listReferences))
 mux.HandleFunc("GET /api/device-references/{id}",wrap(s.referenceDetail))
 mux.HandleFunc("POST /api/device-references/by-ids",wrap(s.referencesByIDs))
 mux.HandleFunc("GET /api/device-references/search",wrap(s.searchReferences))
 mux.HandleFunc("GET /api/device-references/tree",wrap(s.referenceTree))
 mux.HandleFunc("PUT /api/device-references/batch",wrap(s.batchReference))
 mux.HandleFunc("DELETE /api/device-references/duplicates",wrap(s.deduplicateReferences))
 mux.HandleFunc("DELETE /api/device-references/clear",wrap(s.clearReferences))
 mux.HandleFunc("DELETE /api/devices/clear",wrap(s.clearDevices))
 mux.HandleFunc("DELETE /api/database/tables/{tableName}",wrap(s.clearDatabaseTable))
 mux.HandleFunc("GET /api/devices/tree",wrap(s.deviceTree))
 mux.HandleFunc("GET /api/devices/{parentId}/children",wrap(s.deviceChildren))
 mux.HandleFunc("GET /api/devices",wrap(s.listDevices))
 mux.HandleFunc("GET /api/devices/search",wrap(s.searchDevices))
 mux.HandleFunc("GET /api/devices/{id}",wrap(s.deviceDetail))
 mux.HandleFunc("POST /api/devices",wrap(s.createDevice))
 mux.HandleFunc("PUT /api/devices/{id}",wrap(s.updateDevice))
 mux.HandleFunc("DELETE /api/devices/{id}",wrap(s.deleteDevice))
 mux.HandleFunc("GET /api/documents/control-board-page",wrap(s.controlBoard))
 mux.HandleFunc("GET /api/documents/control-board",wrap(s.fullBoard))
 mux.HandleFunc("GET /api/documents/{id}/versions/{versionId}/download",wrap(s.downloadVersion))
 mux.HandleFunc("GET /api/documents/{id}/comparisons/{comparisonId}/download",wrap(s.downloadComparison))
 mux.HandleFunc("GET /api/documents/{id}/comparisons/{comparisonId}",wrap(s.getComparison))
 mux.HandleFunc("GET /api/documents/{id}/versions/{versionId}/comparison",wrap(s.getVersionComparison))
 mux.HandleFunc("GET /api/documents/page",wrap(s.registryPage))
 mux.HandleFunc("GET /api/documents",wrap(s.fullRegistry))
 mux.HandleFunc("POST /api/documents",wrap(s.createDocument))
 mux.HandleFunc("GET /api/documents/{id}/remarks",wrap(s.listRemarks))
 mux.HandleFunc("PUT /api/documents/{id}/remarks/{annotationId}/assignee",wrap(s.assignRemark))
 mux.HandleFunc("POST /api/documents/{id}/remarks/{annotationId}/verify",wrap(s.verifyRemark))
 mux.HandleFunc("POST /api/documents/{id}/remarks/{annotationId}/correction",wrap(s.proposeCorrection))
 mux.HandleFunc("GET /api/documents/{id}/versions/{versionId}/pages/{page}",wrap(s.previewPage))
 mux.HandleFunc("POST /api/documents/{id}/versions/{versionId}/pages/{page}/annotations",wrap(s.createAnnotation))
 mux.HandleFunc("GET /api/documents/{id}/versions/{versionId}/pages/{page}/annotations",wrap(s.listAnnotations))
 mux.HandleFunc("GET /api/documents/review-users",wrap(s.reviewUsers))
 mux.HandleFunc("GET /api/documents/{id}/versions/{versionId}/review",wrap(s.getReview))
 mux.HandleFunc("PUT /api/documents/{id}/versions/{versionId}/review",wrap(s.saveReview))
 mux.HandleFunc("POST /api/documents/{id}/versions/{versionId}/review/decision",wrap(s.decideReview))
 mux.HandleFunc("GET /api/documents/{id}/versions",wrap(s.listVersions))
 mux.HandleFunc("POST /api/documents/{id}/versions",wrap(s.uploadVersion))
 mux.HandleFunc("GET /api/documents/{id}",wrap(s.getDocument))
 mux.HandleFunc("DELETE /api/documents/{id}",wrap(s.deleteDocument))
 mux.HandleFunc("/",func(w http.ResponseWriter,r *http.Request){writeError(w,missing("Маршрут не найден: "+r.Method+" "+r.URL.RequestURI()))})
 return http.HandlerFunc(func(w http.ResponseWriter,r *http.Request){
  raw:=make([]byte,16);if _,e:=rand.Read(raw);e==nil{w.Header().Set("X-Request-ID",hex.EncodeToString(raw))}
  w.Header().Set("X-Content-Type-Options","nosniff")
  w.Header().Set("Cache-Control","no-store")
  if !applyLimits(w,r,apiLimiter,authLimiter){return}
  if s.Pilot&&!s.pilotAllowed(w,r){return}
  mux.ServeHTTP(w,r)
 })
}
func pageParams(r *http.Request)(project,page,size int,err error){
 q:=r.URL.Query();project,err=idValue(q.Get("projectId"),0,1_000_000_000);if err!=nil||project==0{return 0,0,0,fmt.Errorf("project")}
 page,err=idValue(q.Get("page"),1,1_000_000);if err!=nil{return}
 size,err=idValue(q.Get("pageSize"),50,100);return
}
func (s Server) controlBoard(w http.ResponseWriter,r *http.Request,u auth.User){
 project,page,size,e:=pageParams(r);if e!=nil{writeError(w,bad("INVALID_PAGE_QUERY","Укажите проект, страницу и размер 1–100"));return}
 q:=r.URL.Query();today:=q.Get("date");if today==""{today=time.Now().UTC().Format("2006-01-02")}
 status:=q.Get("status");if status==""{status="all"}
 switch status {case "all","draft","in_review","returned","approved":default:writeError(w,bad("INVALID_BOARD_QUERY","Проверьте фильтры и календарную дату"));return}
 // Accept only the documented filter values.
 overdue,mine:=q.Get("overdue"),q.Get("mine");if overdue==""{overdue="0"};if mine==""{mine="0"}
 if _,e=time.Parse("2006-01-02",today);e!=nil||(overdue!="0"&&overdue!="1")||(mine!="0"&&mine!="1"){
  writeError(w,bad("INVALID_BOARD_QUERY","Проверьте фильтры и календарную дату"));return}
 var exists int;e=s.DB.QueryRowContext(r.Context(),"SELECT count(*) FROM projects WHERE id=?",project).Scan(&exists)
 if e!=nil{writeError(w,internal());return};if exists==0{writeError(w,missing("Проект не найден"));return}
 ov,_:=strconv.Atoi(overdue);my,_:=strconv.Atoi(mine)
 out,e:=board.Build(r.Context(),s.DB,board.Params{Project:project,Page:page,Size:size,User:u.ID,Date:today,Status:status,Overdue:ov,Mine:my})
 if e!=nil{writeError(w,internal());return};writeJSON(w,200,out)
}

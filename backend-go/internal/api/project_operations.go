package api

import(
 "bytes"
 "database/sql"
 "encoding/json"
 "errors"
 "fmt"
 "io"
 "mime"
 "net/http"
 "strconv"
 "strings"
 "time"
 "unicode/utf8"

 "github.com/Nestert/AsuOpt/backend-go/internal/auth"
 "github.com/mattn/go-sqlite3"
)
func(s Server) allowWrite(w http.ResponseWriter)bool{
 if !s.WriteFixture&&!s.Edit{writeError(w,&requestError{503,"WRITE_DISABLED","Запись разрешена только в тестовом режиме"});return false};return true
}
func projectObject(w http.ResponseWriter,r *http.Request)(map[string]json.RawMessage,bool){
 r.Body=http.MaxBytesReader(w,r.Body,1<<20);dec:=json.NewDecoder(r.Body)
 var b map[string]json.RawMessage;if e:=dec.Decode(&b);e!=nil||b==nil{projectValidation(w);return nil,false}
 var x any;if e:=dec.Decode(&x);e!=io.EOF{projectValidation(w);return nil,false}
 return b,true
}
func projectString(raw json.RawMessage,min,max int,trim bool)(string,bool){
 var s string;if len(raw)==0||string(raw)=="null"||json.Unmarshal(raw,&s)!=nil{return "",false}
 if trim{s=strings.TrimSpace(s)};n:=utf8.RuneCountInString(s);return s,n>=min&&n<=max
}
func nullableDescription(raw json.RawMessage)(any,bool){
 if len(raw)==0||string(raw)=="null"{return nil,true}
 s,ok:=projectString(raw,0,5000,false);return s,ok
}
func settingsValue(raw json.RawMessage)(any,bool){
 if len(raw)==0{return nil,true}
 var v any;if json.Unmarshal(raw,&v)!=nil{return nil,false}
 switch x:=v.(type){case nil:return nil,true;case bool:if !x{return nil,true};case float64:if x==0{return nil,true};case string:if x==""{return nil,true}}
 var out bytes.Buffer;if e:=json.Compact(&out,raw);e!=nil{return nil,false};return out.String(),true
}
func validTemplate(raw json.RawMessage)bool{
 if len(raw)==0{return true}
 var str string;if json.Unmarshal(raw,&str)==nil&&string(raw)!="null"{if str==""{return false};for _,r:=range str{if r<'0'||r>'9'{return false}};return true}
 var n int;return json.Unmarshal(raw,&n)==nil&&n>0
}
func nowSQL()string{return time.Now().UTC().Format("2006-01-02 15:04:05.000 +00:00")}
func projectError(w http.ResponseWriter){writeJSON(w,500,map[string]string{"message":"Ошибка сервера"})}
func sameSQLNull(a sql.NullString,v any)bool{if v==nil{return !a.Valid};s,ok:=v.(string);return ok&&a.Valid&&s==a.String}
func isUnique(e error)bool{var sqlErr sqlite3.Error;return errors.As(e,&sqlErr)&&(sqlErr.ExtendedCode==sqlite3.ErrConstraintUnique||sqlErr.ExtendedCode==sqlite3.ErrConstraintPrimaryKey)}
func duplicateProject(w http.ResponseWriter){writeJSON(w,400,map[string]string{"message":"Проект с таким кодом уже существует"})}
func(s Server) loadProject(r *http.Request,id int64)(project,error){var p project;e:=p.scan(s.DB.QueryRowContext(r.Context(),"SELECT "+projectColumns+" FROM projects p WHERE p.id=?",id));return p,e}

func (s Server) createProjectRow(w http.ResponseWriter, r *http.Request, name, code string, description, settings any, owner sql.NullInt64) {
	var exists int
	e := s.DB.QueryRowContext(r.Context(), "SELECT count(*) FROM projects WHERE code=?", code).Scan(&exists)
	if e != nil {
		projectError(w)
		return
	}
	if exists > 0 {
		duplicateProject(w)
		return
	}
	now := nowSQL()
	result, e := s.DB.ExecContext(r.Context(), "INSERT INTO projects(name,description,code,status,settings,created_by,created_at,updated_at) VALUES(?,?,?,'active',?,?,?,?)", name, description, code, settings, owner, now, now)
	if e != nil {
		if isUnique(e) {
			duplicateProject(w)
		} else {
			projectError(w)
		}
		return
	}
	id, e := result.LastInsertId()
	if e != nil {
		projectError(w)
		return
	}
	p, e := s.loadProject(r, id)
	if e != nil {
		projectError(w)
		return
	}
	writeJSON(w, 201, p.value())
}
func (s Server) createProject(w http.ResponseWriter, r *http.Request, user auth.User) {
	if !s.allowWrite(w) {
		return
	}
	b, ok := projectObject(w, r)
	if !ok {
		return
	}
	var owner sql.NullInt64
	if s.Pilot {
		for key := range b {
			if key != "name" && key != "description" && key != "code" {
				projectValidation(w)
				return
			}
		}
		owner = sql.NullInt64{Int64: int64(user.ID), Valid: true}
	}
	name, nOK := projectString(b["name"], 1, 255, true)
	code, cOK := projectString(b["code"], 1, 50, true)
	desc, dOK := nullableDescription(b["description"])
	settings, sOK := settingsValue(b["settings"])
	if !nOK || !cOK || !dOK || !sOK || !validTemplate(b["templateId"]) {
		projectValidation(w)
		return
	}
	// Existing TS applyTemplate is a no-op; no unrequested copy of linked devices.
	s.createProjectRow(w, r, name, strings.ToUpper(code), desc, settings, owner)
}
func (s Server) updateProject(w http.ResponseWriter, r *http.Request, user auth.User) {
	if !s.allowWrite(w) {
		return
	}
	b, ok := projectObject(w, r)
	if !ok {
		return
	}
	p, _, ok := s.projectByID(w, r)
	if !ok {
		return
	}
	if s.Pilot {
		if user.Role != "admin" && (!p.owner.Valid || p.owner.Int64 != int64(user.ID)) {
			writeError(w, forbidden())
			return
		}
		status, _ := projectString(b["status"], 1, 20, false)
		if p.status != "active" && !(p.status == "archived" && len(b) == 1 && status == "active") {
			writeError(w, forbidden())
			return
		}
		if len(b) == 0 {
			projectValidation(w)
			return
		}
		for key := range b {
			if key == "name" || key == "description" {
				continue
			}
			if key != "status" || len(b) != 1 || (status != "active" && status != "archived") {
				projectValidation(w)
				return
			}
		}
	}
	changes := []string{}
	args := []any{}
	add := func(column string, value any) { changes = append(changes, column+"=?"); args = append(args, value) }
	if raw, present := b["name"]; present {
		v, ok := projectString(raw, 1, 255, true)
		if !ok {
			projectValidation(w)
			return
		}
		if v != p.name {
			add("name", v)
		}
	}
	if raw, present := b["description"]; present {
		v, ok := nullableDescription(raw)
		if !ok {
			projectValidation(w)
			return
		}
		if !sameSQLNull(p.description, v) {
			add("description", v)
		}
	}
	if raw, present := b["status"]; present {
		v, ok := projectString(raw, 1, 20, false)
		if !ok || (v != "active" && v != "archived" && v != "template") {
			projectValidation(w)
			return
		}
		if v != p.status {
			add("status", v)
		}
	}
	if raw, present := b["settings"]; present {
		v, ok := settingsValue(raw)
		if !ok {
			projectValidation(w)
			return
		}
		if !sameSQLNull(p.settings, v) {
			add("settings", v)
		}
	}
	if len(changes) > 0 {
		add("updated_at", nowSQL())
		args = append(args, p.id)
		where := " WHERE id=?"
		if s.Pilot {
			where += " AND status=?"
			args = append(args, p.status)
		}
		result, e := s.DB.ExecContext(r.Context(), "UPDATE projects SET "+strings.Join(changes, ",")+where, args...)
		if e != nil {
			projectError(w)
			return
		}
		if n, e := result.RowsAffected(); e != nil || n != 1 {
			writeError(w, &requestError{409, "CONFLICT", "Статус проекта изменился. Обновите список проектов"})
			return
		}
	}
	updated, e := s.loadProject(r, int64(p.id))
	if e != nil {
		projectError(w)
		return
	}
	writeJSON(w, 200, updated.value())
}


func(s Server) deleteProject(w http.ResponseWriter,r *http.Request,_ auth.User){
 if !s.allowWrite(w){return};force:=r.URL.Query().Get("force");if force!=""&&force!="true"&&force!="false"{projectValidation(w);return}
 id,e:=strconv.Atoi(r.PathValue("id"));if e!=nil||id<0{projectValidation(w);return}
 tx,e:=s.DB.BeginTx(r.Context(),nil);if e!=nil{projectError(w);return};defer tx.Rollback()
 var code,status string;e=tx.QueryRowContext(r.Context(),"SELECT code,status FROM projects WHERE id=?",id).Scan(&code,&status)
 if errors.Is(e,sql.ErrNoRows){projectMissing(w);return};if e!=nil{projectError(w);return}
 if code=="DEFAULT"{writeJSON(w,400,map[string]string{"message":"Нельзя удалить основной проект"});return}
 message:="Проект архивирован"
 if force=="true"{
  var count int;if e=tx.QueryRowContext(r.Context(),"SELECT count(*) FROM device_references WHERE project_id=?",id).Scan(&count);e!=nil{projectError(w);return}
  if count>0{writeJSON(w,400,map[string]string{"message":fmt.Sprintf("Нельзя удалить проект с устройствами (%d устройств). Сначала удалите все устройства или используйте архивирование.",count)});return}
  if _,e=tx.ExecContext(r.Context(),"DELETE FROM projects WHERE id=?",id);e!=nil{projectError(w);return};message="Проект полностью удален"
 }else if status!="archived"{
  if _,e=tx.ExecContext(r.Context(),"UPDATE projects SET status='archived',updated_at=? WHERE id=?",nowSQL(),id);e!=nil{projectError(w);return}
 }
 if e=tx.Commit();e!=nil{projectError(w);return};writeJSON(w,200,map[string]string{"message":message})
}
func(s Server) copyProject(w http.ResponseWriter,r *http.Request,_ auth.User){
 if !s.allowWrite(w){return};b,ok:=projectObject(w,r);if !ok{return}
 name,nOK:=projectString(b["name"],1,255,false);code,cOK:=projectString(b["code"],1,50,false)
 if !nOK||!cOK{writeJSON(w,400,map[string]string{"message":"Название и код нового проекта обязательны"});return}
 id,e:=strconv.Atoi(r.PathValue("id"));if e!=nil||id<0{projectValidation(w);return}
 source,e:=s.loadProject(r,int64(id));if errors.Is(e,sql.ErrNoRows){writeJSON(w,404,map[string]string{"message":"Исходный проект не найден"});return};if e!=nil{projectError(w);return}
 // Match current TS copy semantics: metadata/settings only, device copy is TODO.
 s.createProjectRow(w,r,name,strings.ToUpper(code),"Копия проекта \""+source.name+"\"",strOrNull(source.settings),sql.NullInt64{})
}
func(s Server) exportProject(w http.ResponseWriter,r *http.Request,_ auth.User){
 p,_,ok:=s.projectByID(w,r);if !ok{return}
 rows,e:=s.DB.QueryContext(r.Context(),`SELECT id,posDesignation,deviceType,description,parentSystem,systemCode,plcType,exVersion,project_id,CAST(createdAt AS TEXT),CAST(updatedAt AS TEXT) FROM device_references WHERE project_id=? ORDER BY id ASC`,p.id)
 if e!=nil{projectError(w);return};defer rows.Close()
 devices:=[]map[string]any{}
 for rows.Next(){var id,projectID int;var pos,kind string;var desc,parent,system,plc,ex,created,updated sql.NullString
  if e=rows.Scan(&id,&pos,&kind,&desc,&parent,&system,&plc,&ex,&projectID,&created,&updated);e!=nil{projectError(w);return}
  devices=append(devices,map[string]any{"id":id,"posDesignation":pos,"deviceType":kind,"description":strOrNull(desc),"parentSystem":strOrNull(parent),"systemCode":strOrNull(system),"plcType":strOrNull(plc),"exVersion":strOrNull(ex),"projectId":projectID,"createdAt":isoTime(created),"updatedAt":isoTime(updated)})
 };if rows.Err()!=nil{projectError(w);return}
 item:=p.value();var settingsObject any;if p.settings.Valid{_ =json.Unmarshal([]byte(p.settings.String),&settingsObject)};item["settingsObject"]=settingsObject
 w.Header().Set("Content-Disposition",mime.FormatMediaType("attachment",map[string]string{"filename":p.code+"_export.json"}))
 writeJSON(w,200,map[string]any{"project":item,"devices":devices,"exportedAt":time.Now().UTC().Format("2006-01-02T15:04:05.000Z"),"version":"1.0","deviceCount":len(devices)})
}

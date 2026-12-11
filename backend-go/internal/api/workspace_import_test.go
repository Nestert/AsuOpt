package api

import (
	"bytes"
	"encoding/json"
	"github.com/golang-jwt/jwt/v5"
	"mime/multipart"
	"net/http/httptest"
	"testing"
	"time"
)

func TestWorkspaceImport(t *testing.T) {
	db, _ := loopFixture(t)
	exec := func(q string) {
		t.Helper()
		if _, e := db.Exec(q); e != nil {
			t.Fatal(e)
		}
	}
	exec(`ALTER TABLE kips ADD COLUMN createdAt;
 ALTER TABLE kips ADD COLUMN updatedAt;
 ALTER TABLE kips ADD COLUMN connectionScheme;
 ALTER TABLE kips ADD COLUMN controlPoints;
 ALTER TABLE zras ADD COLUMN createdAt;
 ALTER TABLE zras ADD COLUMN updatedAt;
 ALTER TABLE zras ADD COLUMN designType;
 ALTER TABLE zras ADD COLUMN valveType;
 ALTER TABLE zras ADD COLUMN category;
 ALTER TABLE signals ADD COLUMN category;
 ALTER TABLE signals ADD COLUMN description;
 ALTER TABLE signals ADD COLUMN voltage;
 ALTER TABLE signals ADD COLUMN connectionType;
 ALTER TABLE signals ADD COLUMN totalCount;
 ALTER TABLE signals ADD COLUMN project_id;
 ALTER TABLE signals ADD COLUMN createdAt;
 ALTER TABLE signals ADD COLUMN updatedAt;
 INSERT INTO device_references(project_id,posDesignation,deviceType,createdAt,updatedAt) VALUES(2,'PT3','Other','','');`)
	check := func(q string, want int) {
		t.Helper()
		var n int
		if e := db.QueryRow(q).Scan(&n); e != nil || n != want {
			t.Fatalf("%s got %d want %d %v", q, n, want, e)
		}
	}
	s := Server{DB: db, Pilot: true, Edit: true, Secret: []byte("synthetic")}
	token, e := jwt.NewWithClaims(jwt.SigningMethodHS256, jwt.MapClaims{"id": 1, "exp": time.Now().Add(time.Hour).Unix()}).SignedString(s.Secret)
	if e != nil {
		t.Fatal(e)
	}
	h := s.Handler()
	match := ""
	call := func(kind, action, raw, mapping string, status int) record {
		t.Helper()
		var b bytes.Buffer
		form := multipart.NewWriter(&b)
		for k, v := range map[string]string{"kind": kind, "action": action, "columnMap": mapping} {
			if e := form.WriteField(k, v); e != nil {
				t.Fatal(e)
			}
		}
		if raw != "" {
			f, e := form.CreateFormFile("file", "upload.csv")
			if e != nil {
				t.Fatal(e)
			}
			if _, e = f.Write([]byte(raw)); e != nil {
				t.Fatal(e)
			}
		}
		if e := form.Close(); e != nil {
			t.Fatal(e)
		}
		r := httptest.NewRequest("POST", "/api/v2/projects/1/import", &b)
		r.Header.Set("Content-Type", form.FormDataContentType())
		r.Header.Set("If-Match", match)
		r.Header.Set("Authorization", "Bearer "+token)
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		if w.Code != status {
			t.Fatalf("%s %s got %d want %d: %s", kind, action, w.Code, status, w.Body.String())
		}
		var out record
		if e := json.Unmarshal(w.Body.Bytes(), &out); e != nil {
			t.Fatal(e)
		}
		return out
	}
	kip := "\ufeffТег;Тип прибора;Схема подключения;Количество точек контроля\nPT3;Датчик;A;2\nPT3;Датчик;A;2\nPT1;Датчик;B;1"
	mapping := `{"posDesignation":"Тег"}`
	call("kip", "apply", kip, mapping, 403)
	exec("UPDATE users SET role='admin'")
	if preview := call("kip", "preview", kip, "", 200); preview["invalid"] == float64(0) {
		t.Fatal(preview)
	}
	if preview := call("kip", "preview", kip, mapping, 200); preview["added"] != float64(1) || preview["duplicates"] != float64(2) {
		t.Fatal(preview)
	}
	check("SELECT count(*) FROM kips", 0)
	badCSV := kip + "\nPT4;Датчик;A;-1"
	call("kip", "apply", badCSV, mapping, 400)
	check("SELECT count(*) FROM device_references WHERE project_id=1", 2)
	call("kip", "apply", kip, mapping, 200)
	if again := call("kip", "apply", kip, mapping, 200); again["added"] != float64(0) {
		t.Fatal(again)
	}
	check("SELECT count(*) FROM kips WHERE project_id=1 AND controlPoints=2", 1)
	call("zra", "apply", "Позиция запорной арматуры,Конструктивное исполнение,Категория\nV1,Шаровый,a", "", 200)
	check("SELECT count(*) FROM zras WHERE project_id=1 AND designType='Шаровый'", 1)
	signals := "Категория;Вид сигнала;Описание сигнала\nA;ai;Давление"
	call("signals", "apply", signals, "", 200)
	call("signals", "apply", signals, "", 200)
	if repeat := call("signals", "preview", "Категория;Вид сигнала;Описание сигнала\na;AI;давление", "", 200); repeat["duplicates"] != float64(1) {
		t.Fatal(repeat)
	}
	check("SELECT count(*) FROM signals s JOIN project_signals p ON s.id=p.signal_id WHERE s.category='A' AND s.type='AI' AND s.project_id=1 AND p.project_id=1", 1)
	call("signals", "apply", signals+"\nB;???;Неизвестно", "", 400)
	check("SELECT count(*) FROM device_history", 2)
	if report := call("assign", "preview", "", "", 200); report["added"] != float64(2) {
		t.Fatal(report)
	} else {
		match, _ = report["token"].(string)
	}
	exec("UPDATE device_references SET revision=3 WHERE project_id=1 AND posDesignation='V1'")
	call("assign", "apply", "", "", 409)
	exec("UPDATE device_references SET revision=1 WHERE project_id=1 AND posDesignation='V1'")
	check("SELECT count(*) FROM assignments", 3)
	call("assign", "apply", "", "", 200)
	match = ""
	call("assign", "apply", "", "", 200)
	check("SELECT count(*) FROM assignments WHERE project_id=1", 4)
	check("SELECT count(*) FROM device_references WHERE revision=2 AND project_id=1", 2)
	check("SELECT count(*) FROM device_history WHERE project_id=1", 4)
	check("SELECT count(*) FROM assignments WHERE project_id=2", 1)
	check("SELECT count(*) FROM project_signals WHERE project_id=2", 1)
	check("SELECT count(*) FROM device_references WHERE project_id=2 AND revision=1", 2)
	exec("UPDATE projects SET status='archived' WHERE id=1")
	call("kip", "apply", kip, mapping, 403)
}

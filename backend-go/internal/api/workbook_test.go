package api

import (
	"bytes"
	"database/sql"
	"encoding/json"
	"github.com/Nestert/AsuOpt/backend-go/internal/engineering"
	"github.com/golang-jwt/jwt/v5"
	"mime/multipart"
	"net/http/httptest"
	"os"
	"testing"
	"time"
)

type workbookCall func(action string, files [][]byte, fields map[string]string, token string, status int) record

func workbookFixture(t *testing.T) (*sql.DB, workbookCall) {
	t.Helper()
	db, e := sql.Open("sqlite3", ":memory:?_foreign_keys=on")
	if e != nil {
		t.Fatal(e)
	}
	db.SetMaxOpenConns(1)
	t.Cleanup(func() { db.Close() })
	schema, e := os.ReadFile("../../cmd/asuopt/schema.sql")
	if e != nil {
		t.Fatal(e)
	}
	if _, e = db.Exec(string(schema) + `
 INSERT INTO users(id,username,email,password,role,is_active,created_at,updated_at) VALUES(1,'engineer','a@b.c','','admin',1,'','');
 INSERT INTO projects(id,name,code,created_at,updated_at) VALUES(1,'A','X','',''),(2,'B','Y','','');`); e != nil {
		t.Fatal(e)
	}
	server := Server{DB: db, Pilot: true, Edit: true, Secret: []byte("test-only")}
	h := server.Handler()
	auth, _ := jwt.NewWithClaims(jwt.SigningMethodHS256, jwt.MapClaims{"id": 1, "exp": time.Now().Add(time.Hour).Unix()}).SignedString(server.Secret)
	return db, func(action string, files [][]byte, fields map[string]string, token string, status int) record {
		t.Helper()
		var b bytes.Buffer
		form := multipart.NewWriter(&b)
		form.WriteField("action", action)
		for k, v := range fields {
			form.WriteField(k, v)
		}
		for _, file := range files {
			f, _ := form.CreateFormFile("file", "test.xlsx")
			f.Write(file)
		}
		form.Close()
		method, path := "POST", "/api/v2/projects/1/import/books"
		if action == "get" || action == "export" {
			method = "GET"
		}
		if action == "export" {
			path += "/export?kind=" + fields["kind"]
		}
		if action == "copy" {
			path = "/api/v2/projects/1/copy"
			b.Reset()
			b.WriteString(`{"name":"Копия","code":"COPY"}`)
		}
		r := httptest.NewRequest(method, path, &b)
		r.Header.Set("Authorization", "Bearer "+auth)
		r.Header.Set("If-Match", token)
		r.Header.Set("Content-Type", form.FormDataContentType())
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		if w.Code != status {
			t.Fatalf("%s status %d want %d %.450s", action, w.Code, status, w.Body.String())
		}
		if action == "export" && status == 200 {
			return record{"data": w.Body.Bytes()}
		}
		var out record
		if e := json.Unmarshal(w.Body.Bytes(), &out); e != nil {
			t.Fatal(e)
		}
		return out
	}
}

func TestExcelWorkflow(t *testing.T) {
	db, call := workbookFixture(t)
	file := func(desc string) [][]byte {
		b, err := makeXLSX("Лист", []sheetColumn{{"Тэг", 14}, {"Тип прибора", 25}, {"Описание", 30}}, [][]any{{"PT-1", "Манометр", desc}}, true)
		if err != nil {
			t.Fatal(err)
		}
		return [][]byte{b}
	}
	old := file("Первая")
	get := func(q string) string {
		var v string
		if err := db.QueryRow(q).Scan(&v); err != nil {
			t.Fatal(err)
		}
		return v
	}
	opts := map[string]string{"options": `[{"kind":"kip"}]`, "acknowledge": "yes"}
	first := call("preview", old, opts, "", 200)
	if get("SELECT count(*) FROM device_references") != "0" || len(first["changes"].([]any)) != 1 {
		t.Fatal(first)
	}
	call("apply", old, opts, "", 409)
	call("apply", file("Подмена"), opts, first["token"].(string), 409)
	call("apply", old, opts, first["token"].(string), 200)
	if get("SELECT description FROM device_references") != "Первая" {
		t.Fatal("first import")
	}
	if again := call("preview", old, opts, "", 200); len(again["changes"].([]any)) != 0 {
		t.Fatal(again["changes"])
	}
	if _, err := db.Exec("UPDATE device_references SET description='Вручную', revision=revision+1"); err != nil {
		t.Fatal(err)
	}
	changed := file("Вторая")
	next := call("preview", changed, opts, "", 200)
	change := next["changes"].([]any)[0].(record)
	if change["status"] != "conflict" {
		t.Fatal(change)
	}
	call("apply", changed, opts, next["token"].(string), 200)
	if get("SELECT description FROM device_references") != "Вручную" {
		t.Fatal("manual edit overwritten")
	}
	export := call("export", nil, map[string]string{"kind": "kip"}, "", 200)
	book, err := engineering.ReadBook(export["data"].([]byte))
	if err != nil || book.Sheets[0].Rows[2][2] != "Вручную" {
		t.Fatal(book, err)
	}
	next = call("preview", changed, opts, "", 200)
	opts["accept"] = encodeJSON([]any{change["key"]})
	call("apply", changed, opts, next["token"].(string), 200)
	if get("SELECT description FROM device_references") != "Вторая" {
		t.Fatal("explicit update lost")
	}
	if get("SELECT count(*) FROM device_references WHERE project_id=2") != "0" {
		t.Fatal("foreign project")
	}
	db.Exec("UPDATE projects SET status='archived'")
	call("apply", old, opts, "", 403)
	db.Exec("UPDATE users SET role='user'")
	call("get", nil, nil, "", 403)
}
func TestLocalWorkbookSet(t *testing.T) {
	var files [][]byte
	for _, name := range []string{"KIP", "ZRA", "P7"} {
		path := os.Getenv("ASUOPT_" + name + "_TEST_FILE")
		if path == "" {
			t.Skip("optional external workbooks")
		}
		b, e := os.ReadFile(path)
		if e != nil {
			t.Fatal(e)
		}
		files = append(files, b)
	}
	db, call := workbookFixture(t)
	result := call("preview", files, nil, "", 200)
	for key, want := range map[string]int{"signals": 1315, "matches": 577, "equipment": 579, "cabinets": 15, "templates": 168} {
		if n := len(result[key].([]any)); n != want {
			t.Fatalf("%s got %d want %d", key, n, want)
		}
	}
	counts := map[string]int{}
	for _, v := range result["matches"].([]any) {
		counts[v.(record)["match"].(string)]++
	}
	if counts["По оборудованию"] != 312 || counts["Только компонент"] != 81 || counts["Нет совпадения"] != 184 {
		t.Fatal(counts)
	}
	for _, p := range result["problems"].([]any) {
		if p.(record)["level"] == "error" {
			t.Fatal(p)
		}
	}
	token := result["token"].(string)
	call("apply", files, nil, token, 400)
	call("apply", files, map[string]string{"acknowledge": "yes"}, token, 200)
	if got := call("get", nil, nil, "", 200); encodeJSON(got["cabinets"]) != encodeJSON(result["cabinets"]) {
		t.Error("cabinet summary changed after import")
	}
	call("copy", nil, nil, "", 200)
	for table, want := range map[string]int{"workbook_sources": 3, "workbook_refs": 844, "workbook_signals": 168, "signal_loops": 1315} {
		var n int
		if err := db.QueryRow("SELECT count(*) FROM " + table + " WHERE project_id=3").Scan(&n); err != nil || n != want {
			t.Errorf("copy %s got %d want %d %v", table, n, want, err)
		}
	}
	for table, n := range map[string]int{"kips": 433, "zras": 144, "device_references": 844, "assignments": 1315, "signal_loops": 1315, "workbook_signals": 168, "workbook_sources": 3} {
		var count int
		if err := db.QueryRow("SELECT count(*) FROM " + table + " WHERE project_id=1").Scan(&count); err != nil || count != n {
			t.Fatalf("%s %d expected %d: %v", table, count, n, err)
		}
	}
	repeat := call("preview", files, nil, "", 200)
	if changes := repeat["changes"].([]any); len(changes) > 0 {
		t.Fatalf("repeat %d, first %v", len(changes), changes[0])
	}
	for i, kind := range []string{"list-kip", "list-zra", "p7"} {
		b := call("export", nil, map[string]string{"kind": kind}, "", 200)["data"].([]byte)
		if !bytes.Equal(b, files[i]) {
			t.Errorf("unchanged %s export is different", kind)
		}
		if _, err := engineering.ReadBook(b); err != nil {
			t.Fatal(err)
		}
	}
}

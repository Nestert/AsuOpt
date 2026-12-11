package api

import (
	"database/sql"
	"encoding/json"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"
)

func restoredProjects(t *testing.T, edit bool) func(int, string, string, string, int) record {
	t.Helper()
	db, e := sql.Open("sqlite3", ":memory:?_foreign_keys=on")
	if e != nil {
		t.Fatal(e)
	}
	t.Cleanup(func() { db.Close() })
	db.SetMaxOpenConns(1)
	_, e = db.Exec(`CREATE TABLE users(id INTEGER PRIMARY KEY,username TEXT UNIQUE,email TEXT UNIQUE,role TEXT,is_active BOOLEAN,password,created_at,updated_at);
 INSERT INTO users(id,username,email,role,is_active) VALUES(1,'engineer','','user',1),(2,'admin','admin@example.org','admin',1),(3,'other','other@example.org','user',1);
 CREATE TABLE projects(id INTEGER PRIMARY KEY,name TEXT,description TEXT,code TEXT UNIQUE,status TEXT,created_by INTEGER REFERENCES users(id),settings TEXT,created_at,updated_at);
 CREATE TABLE device_references(id INTEGER PRIMARY KEY,project_id INTEGER REFERENCES projects(id));`)
	if e != nil {
		t.Fatal(e)
	}
	s := Server{Pilot: true, Edit: edit, DB: db, Secret: []byte("workspace-test")}
	handler := s.Handler()
	return func(user int, method, path, body string, status int) record {
		t.Helper()
		r := httptest.NewRequest(method, "/api/"+path, strings.NewReader(body))
		if user != 0 {
			token, e := jwt.NewWithClaims(jwt.SigningMethodHS256, jwt.MapClaims{"id": user, "exp": time.Now().Add(time.Hour).Unix()}).SignedString(s.Secret)
			if e != nil {
				t.Fatal(e)
			}
			r.Header.Set("Authorization", "Bearer "+token)
		}
		r.Header.Set("Content-Type", "application/json")
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, r)
		if w.Code != status {
			t.Fatalf("%s %s got %d want %d: %s", method, path, w.Code, status, w.Body.String())
		}
		var out record
		if e := json.Unmarshal(w.Body.Bytes(), &out); e != nil {
			t.Fatal(e)
		}
		return out
	}
}

func TestRestoredProjectsLifecycle(t *testing.T) {
	call := restoredProjects(t, true)
	const body = `{"name":" Plant ","code":" p1 ","description":"alpha"}`
	call(0, "POST", "projects", body, 401)
	created := call(1, "POST", "projects", body, 201)
	if created["createdBy"] != float64(1) || created["name"] != "Plant" || created["code"] != "P1" {
		t.Fatal(created)
	}
	call(1, "POST", "projects", body, 400)
	call(1, "POST", "projects", `{"name":"T","code":"T","templateId":1}`, 400)
	call(3, "PUT", "projects/1", `{"name":"Other"}`, 403)
	call(1, "PUT", "projects/1", `{"status":"template"}`, 400)
	call(1, "PUT", "projects/1", `{"name":"New","description":null}`, 200)
	call(1, "PUT", "projects/1", `{"status":"archived"}`, 200)
	call(2, "PUT", "projects/1", `{"status":"active","name":"Wrong"}`, 403)
	call(1, "PUT", "projects/1", `{"name":"Wrong"}`, 403)
	call(2, "DELETE", "projects/1?force=true", "", 403)
	if item := call(1, "GET", "projects/1", "", 200); item["status"] != "archived" || item["name"] != "New" || item["description"] != nil {
		t.Fatal(item)
	}
	if item := call(2, "PUT", "projects/1", `{"status":"active"}`, 200); item["status"] != "active" {
		t.Fatal(item)
	}
	call(2, "POST", "projects/1/copy", body, 403)
	call(2, "GET", "projects/1/impact-snapshot", "", 403)
}

func TestRestoredRegistration(t *testing.T) {
	call := restoredProjects(t, true)
	const body = `{"username":"member","email":"member@example.org","password":"sample-test","role":"admin"}`
	out := call(0, "POST", "auth/register", body, 201)
	if out["token"] == nil || out["user"].(record)["role"] != "user" {
		t.Fatal("registration must issue a regular user session")
	}
	call(0, "POST", "auth/register", body, 409)
	login := call(0, "POST", "auth/login", body, 200)
	if login["user"].(record)["role"] != "user" {
		t.Fatal("role persisted incorrectly")
	}
}

func TestRestoredReadOnly(t *testing.T) {
	call := restoredProjects(t, false)
	call(0, "POST", "auth/register", "{}", 403)
	call(2, "POST", "projects", "{}", 403)
	call(2, "PUT", "projects/1", "{}", 403)
}

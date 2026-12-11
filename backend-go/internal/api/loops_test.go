package api

import (
	"database/sql"
	"encoding/json"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"
)

type loopClient func(string, string, int) record

func loopFixture(t *testing.T) (*sql.DB, loopClient) {
	t.Helper()
	db, e := sql.Open("sqlite3", ":memory:?_foreign_keys=on")
	if e != nil {
		t.Fatal(e)
	}
	t.Cleanup(func() { db.Close() })
	db.SetMaxOpenConns(1)
	exec := func(q string) {
		if _, e := db.Exec(q); e != nil {
			t.Fatal(e)
		}
	}
	exec(`CREATE TABLE users(id INTEGER PRIMARY KEY,username TEXT,email TEXT,role TEXT,is_active INTEGER);
 CREATE TABLE projects(id INTEGER PRIMARY KEY,status TEXT);
 CREATE TABLE device_references(id,posDesignation,deviceType,description,parentSystem,systemCode,plcType,exVersion,project_id,createdAt,updatedAt);
 CREATE TABLE signals(id INTEGER PRIMARY KEY,name TEXT,type TEXT);
 CREATE TABLE kips(deviceReferenceId INTEGER,project_id INTEGER,id INTEGER PRIMARY KEY);
 CREATE TABLE zras(deviceReferenceId INTEGER,project_id INTEGER,id INTEGER PRIMARY KEY);
 CREATE TABLE documents(id INTEGER PRIMARY KEY,project_id INTEGER,name TEXT);
 CREATE TABLE document_versions(id INTEGER PRIMARY KEY,document_id INTEGER,version_number INTEGER);`)
	for _, file := range []string{"010_engineering.sql", "011_loops.sql"} {
		migration, e := os.ReadFile("../../../scripts/" + file)
		if e != nil {
			t.Fatal(e)
		}
		exec(string(migration))
	}
	exec(`INSERT INTO users VALUES (1,'engineer','','user',1);
 INSERT INTO projects VALUES (1,'active'),(2,'active');
 INSERT INTO device_references(id,project_id,posDesignation,deviceType,createdAt,updatedAt)
 VALUES (10,1,'PT1','Датчик','',''),(11,1,'PT2','Датчик','',''),(20,2,'PT1','Датчик','','');
 INSERT INTO signals VALUES(1,'Давление','AI'),(2,'Давление','AI');
 INSERT INTO project_signals(project_id,signal_id) VALUES(1,1),(2,2);
 INSERT INTO assignments VALUES(1,10,1,3),(1,11,1,1),(2,20,2,3);
 INSERT INTO documents VALUES(1,1,'Чертёж'),(2,2,'Чужой');
 INSERT INTO document_versions VALUES(1,1,3),(2,2,4);
 INSERT INTO drawing_links VALUES(1,10,1,7),(1,10,2,3);`)
	s := Server{DB: db, Pilot: true, Edit: true, Secret: []byte("loop-fixture")}
	token, e := jwt.NewWithClaims(jwt.SigningMethodHS256, jwt.MapClaims{"id": 1, "exp": time.Now().Add(time.Hour).Unix()}).SignedString(s.Secret)
	if e != nil {
		t.Fatal(e)
	}
	handler := s.Handler()
	return db, func(path, body string, status int) record {
		t.Helper()
		method := "GET"
		if body != "" {
			method = "PUT"
		}
		r := httptest.NewRequest(method, "/api/v2/projects/"+path, strings.NewReader(body))
		r.Header.Set("Authorization", "Bearer "+token)
		r.Header.Set("Content-Type", "application/json")
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, r)
		if w.Code != status {
			t.Fatalf("%s %s got %d want %d: %s", method, path, w.Code, status, w.Body.String())
		}
		var row record
		if e := json.Unmarshal(w.Body.Bytes(), &row); e != nil {
			t.Fatal(e)
		}
		return row
	}
}

const loopPut = `{"referenceId":10,"signalId":1,"ordinal":2,"revision":1,"values":{"nature":"physical","cabinet":"ШУ","plc":"PLC1","station":"S1","module":"SM","slot":"01","channel":"0","address":"%IW2","interface":"4-20 mA","cable":"K1","core":"1","terminal":"XT1:1","variable":"PT1_P","dataType":"INT","scada":"Station.P"}}`
const loopGet = "1/loops/passport?ref=10&signal=1&ordinal=2"

func TestLoopsPassport(t *testing.T) {
	db, call := loopFixture(t)
	call("1/loops", loopPut, 200)
	got := call(loopGet, "", 200)
	if got["revision"] != float64(2) || got["variable"] != "PT1_P" || got["type"] != "AI" || got["slot"] != "01" || got["scada"] != "Station.P" {
		t.Fatal(got)
	}
	if links := got["links"].([]any); len(links) != 1 || links[0].(record)["page"] != float64(7) {
		t.Fatal(links)
	}
	page := call("1/loops?limit=2&offset=1", "", 200)
	items := page["items"].([]any)
	if page["total"] != float64(4) || len(items) != 2 || items[0].(record)["cable"] != "K1" || items[1].(record)["ordinal"] != float64(3) || items[1].(record)["channel"] != "" {
		t.Fatal(page)
	}
	for query, want := range map[string]int{"q=pt1_p": 1, "q=PT1": 3, "state=placed": 1, "state=empty": 3, "type=DI": 0} {
		if page := call("1/loops?"+query, "", 200); page["total"] != float64(want) {
			t.Fatalf("%s: %v", query, page)
		}
	}
	if _, e := db.Exec("UPDATE assignments SET quantity=1000000 WHERE reference_id=10"); e != nil {
		t.Fatal(e)
	}
	tail := call("1/loops?offset=999999&limit=1", "", 200)
	if tail["items"].([]any)[0].(record)["ordinal"] != float64(1000000) {
		t.Fatal(tail)
	}
}

func TestLoopsProtectAssignments(t *testing.T) {
	db, call := loopFixture(t)
	call("1/loops", loopPut, 200)
	call("1/loops", loopPut, 409)
	call("1/devices/10", `{"revision":2,"assignments":[{"signalId":1,"count":1}]}`, 409)
	call("1/devices/10", `{"revision":2,"assignments":[]}`, 409)
	call("1/devices/10", `{"revision":2,"assignments":[{"signalId":1,"count":4}]}`, 200)
	if got := call(loopGet, "", 200); got["channel"] != "0" || got["revision"] != float64(3) {
		t.Fatal(got)
	}
	call("1/loops", `{"revision":3,"referenceId":10,"signalId":1,"ordinal":2,"clear":true}`, 200)
	call("1/devices/10", `{"revision":4,"assignments":[]}`, 200)
	var n int
	if e := db.QueryRow("SELECT count(*) FROM device_history").Scan(&n); e != nil || n != 4 {
		t.Fatal(n, e)
	}
}

func TestLoopsCopyAndExport(t *testing.T) {
	db, call := loopFixture(t)
	call("1/loops", loopPut, 200)
	tx, e := db.Begin()
	if e != nil {
		t.Fatal(e)
	}
	defer tx.Rollback()
	a := workspace{Tx: tx, project: 1, request: httptest.NewRequest("GET", "/", nil)}
	if e = a.copyLoops(2, map[any]int64{int64(10): 20}, map[any]int64{int64(1): 2}); e != nil {
		t.Fatal(e)
	}
	if e = tx.Commit(); e != nil {
		t.Fatal(e)
	}
	call("1/loops", `{"revision":2,"referenceId":10,"signalId":1,"ordinal":2,"values":{"terminal":"XT1:2"}}`, 200)
	if got := call("2/loops/passport?ref=20&signal=2&ordinal=2", "", 200); got["terminal"] != "XT1:1" || got["revision"] != float64(1) {
		t.Fatal(got)
	}
	tx, e = db.Begin()
	if e != nil {
		t.Fatal(e)
	}
	defer tx.Rollback()
	a.Tx = tx
	rows, e := a.loopExport()
	if e != nil || len(rows) != 4 || rows[1]["terminal"] != "XT1:2" || rows[1]["dataType"] != "INT" || rows[1]["address"] != "%IW2" || rows[2]["variable"] != "" {
		t.Fatal(rows, e)
	}
}

func TestLoopsScopeAndConflicts(t *testing.T) {
	db, call := loopFixture(t)
	call("2/loops", loopPut, 404)
	call("1/loops", strings.Replace(loopPut, `"ordinal":2`, `"ordinal":4`, 1), 404)
	call("1/loops", strings.Replace(loopPut, "physical", "network", 1), 400)
	call("1/loops", loopPut, 200)
	call("2/loops", strings.NewReplacer(`"referenceId":10`, `"referenceId":20`, `"signalId":1`, `"signalId":2`).Replace(loopPut), 200)
	for _, values := range []string{
		`"nature":"physical","cabinet":" шу ","plc":"plc1","station":"S1","module":"SM","slot":"01","channel":"0"`,
		`"nature":"physical","cable":"k1","core":"1"`,
		`"nature":"logical","variable":"pt1_p","plc":"PLC1"`,
		`"nature":"physical","cabinet":"ШУ","terminal":"XT1:1"`,
	} {
		call("1/loops", `{"revision":1,"referenceId":11,"signalId":1,"ordinal":1,"values":{`+values+`}}`, 409)
	}
	if _, e := db.Exec("UPDATE projects SET status='archived' WHERE id=1"); e != nil {
		t.Fatal(e)
	}
	call("1/loops", loopPut, 403)
	call(loopGet, "", 200)
}
func TestLoopsValidateEdits(t *testing.T) {
	_, call := loopFixture(t)
	call("1/loops", loopPut, 200)
	for _, values := range []string{
		`"variable":null`,
		`"project_id":"2"`,
		`"dataType":"wrong"`,
		`"cable":""`,
		`"cabinet":""`,
		`"station":""`,
		`"address":"IW2\nIW3"`,
	} {
		call("1/loops", `{"revision":2,"referenceId":10,"signalId":1,"ordinal":2,"values":{`+values+`}}`, 400)
	}
	if row := call(loopGet, "", 200); row["revision"] != float64(2) || row["variable"] != "PT1_P" {
		t.Fatal(row)
	}
}
func TestLoopsUnclassifiedFilter(t *testing.T) {
	_, call := loopFixture(t)
	call("1/loops", `{"revision":1,"referenceId":10,"signalId":1,"ordinal":2,"values":{"nature":"unclassified","note":"Нужно уточнить"}}`, 200)
	if row := call("1/loops?state=unclassified", "", 200); row["total"] != float64(1) {
		t.Fatal(row)
	}
}
func TestLoopsOversizedExport(t *testing.T) {
	db, call := loopFixture(t)
	if _, e := db.Exec("UPDATE assignments SET quantity=50000 WHERE reference_id=10"); e != nil {
		t.Fatal(e)
	}
	call("1/exchange", "", 422)
}

package api

import (
	"archive/zip"
	"bytes"
	"database/sql"
	"encoding/json"
	"io"
	"net/http/httptest"
	"os/exec"
	"strings"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"
)

func signalWorkspaceFixture(t *testing.T) (*sql.DB, func(string, string, string, int, ...string) []byte) {
	t.Helper()
	db, _ := loopFixture(t)
	_, err := db.Exec(`ALTER TABLE signals ADD COLUMN description TEXT;
 ALTER TABLE signals ADD COLUMN category TEXT;
 ALTER TABLE signals ADD COLUMN connectionType TEXT;
 ALTER TABLE signals ADD COLUMN voltage TEXT;
 ALTER TABLE signals ADD COLUMN createdAt DATETIME;
 ALTER TABLE signals ADD COLUMN updatedAt DATETIME;
 ALTER TABLE signals ADD COLUMN totalCount INTEGER NOT NULL DEFAULT 99;
 INSERT INTO projects VALUES(3,'active'),(4,'archived');
 INSERT INTO issues VALUES(1,1,1,'','','{"name":"Давление"}','old',x'01');
 UPDATE users SET role='admin';`)
	if err != nil {
		t.Fatal(err)
	}
	s := Server{DB: db, Pilot: true, Edit: true, Secret: []byte("signals"), PDFWorker: "../../../server/src/workers/render_pdf_page.py"}
	token, err := jwt.NewWithClaims(jwt.SigningMethodHS256, jwt.MapClaims{"id": 1, "exp": time.Now().Add(time.Hour).Unix()}).SignedString(s.Secret)
	if err != nil {
		t.Fatal(err)
	}
	h := s.Handler()
	return db, func(method, path, body string, code int, match ...string) []byte {
		t.Helper()
		r := httptest.NewRequest(method, "/api/v2/projects/"+path, strings.NewReader(body))
		r.Header.Set("Authorization", "Bearer "+token)
		r.Header.Set("Content-Type", "application/json")
		if len(match) > 0 {
			r.Header.Set("If-Match", match[0])
		}
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		if w.Code != code {
			t.Fatalf("%s %s got %d want %d %.500s", method, path, w.Code, code, w.Body.String())
		}
		return w.Body.Bytes()
	}
}

func TestProjectSignalsAccessAndTotals(t *testing.T) {
	db, call := signalWorkspaceFixture(t)
	var result struct {
		Items  []struct{ ID, Quantity, Devices int }
		Totals map[string]int
	}
	if err := json.Unmarshal(call("GET", "1/signals", "", 200), &result); err != nil {
		t.Fatal(err)
	}
	if len(result.Items) != 1 || result.Items[0].ID != 1 || result.Items[0].Quantity != 4 || result.Items[0].Devices != 2 || result.Totals["AI"] != 4 || result.Totals["DI"] != 0 {
		t.Fatal(result)
	}
	const body = `{"name":"Сбой","type":"DI"}`
	call("PUT", "1/signals/2", body, 404)
	call("DELETE", "1/signals/2", "", 404)
	call("PUT", "1/signals/1", body, 409)
	call("DELETE", "1/signals/1", "", 409)
	call("POST", "4/signals", body, 403)
	call("POST", "1/signals", `{"name":" давление ","type":"AI"}`, 409)
	for _, v := range []string{`{"name":"  ","type":"AI"}`, `{"name":"value","type":"X"}`, `{"name":"x","type":"DI","totalCount":50}`} {
		call("POST", "1/signals", v, 400)
	}
	if _, err := db.Exec("UPDATE users SET role='user'"); err != nil {
		t.Fatal(err)
	}
	call("POST", "1/signals", body, 403)
	call("PUT", "1/signals/1", body, 403)
	call("DELETE", "1/signals/1", "", 403)
}

func TestProjectSignalsEmptyAndShared(t *testing.T) {
	db, call := signalWorkspaceFixture(t)
	if _, err := db.Exec(`INSERT INTO project_signals(project_id,signal_id) VALUES(3,1);`); err != nil {
		t.Fatal(err)
	}
	call("PUT", "3/signals/1", `{"name":"Новое","type":"DI"}`, 200)
	var name, snapshot string
	if err := db.QueryRow("SELECT name,snapshot FROM signals,issues WHERE signals.id=1").Scan(&name, &snapshot); err != nil || name != "Давление" || snapshot != `{"name":"Давление"}` {
		t.Fatal(name, snapshot, err)
	}
	call("DELETE", "3/signals/1", "", 404)
	call("DELETE", "3/signals/3", "", 200)
	if _, err := db.Exec("ALTER TABLE signals ADD COLUMN project_id INTEGER NOT NULL DEFAULT 1"); err != nil {
		t.Fatal(err)
	}
	const data = `{"name":" Давление ","type":"AI","connectionType":"2-провод","voltage":"4-20mA"}`
	call("POST", "3/signals", data, 200)
	var id string
	if err := db.QueryRow(`SELECT s.id FROM signals s JOIN project_signals p ON p.signal_id=s.id
 WHERE p.project_id=3 AND s.project_id=3 AND s.totalCount=0 AND s.name='Давление' AND s.voltage='4-20mA'`).Scan(&id); err != nil {
		t.Fatal(err)
	}
	var list struct{ Items []struct{ Token string } }
	if err := json.Unmarshal(call("GET", "3/signals", "", 200), &list); err != nil || len(list.Items) != 1 || list.Items[0].Token == "" {
		t.Fatal(err, list)
	}
	match := `"` + list.Items[0].Token + `"`
	call("PUT", "3/signals/"+id, `{"name":"Температура","type":"AI"}`, 200, match)
	call("PUT", "3/signals/"+id, data, 409, match)
	call("DELETE", "3/signals/"+id, "", 409, match)
	if !bytes.Contains(call("GET", "3/signals", "", 200), []byte("Температура")) {
		t.Fatal("update missing")
	}
	call("DELETE", "3/signals/"+id, "", 200)
	if !bytes.Contains(call("GET", "3/signals", "", 200), []byte(`"items":[]`)) {
		t.Fatal("delete failed")
	}
}

func TestProjectSignalsExport(t *testing.T) {
	db, call := signalWorkspaceFixture(t)
	if _, err := db.Exec(`UPDATE signals SET description='Подача',voltage='4-20 mA',category='Расход',connectionType='2-провод' WHERE id=1;
 INSERT INTO signal_loops(project_id,reference_id,signal_id,ordinal,tag,plc,variable,address)
 VALUES(1,10,1,2,'PT1-ТЕГ','PLC1','PT1_P','%IW4'),(2,20,2,1,'SECRET','PLC2','SECRET','%IW8')`); err != nil {
		t.Fatal(err)
	}
	data := call("GET", "1/signals/export", "", 200)
	z, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		t.Fatal(err)
	}
	f, err := z.Open("xl/worksheets/sheet1.xml")
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	b, err := io.ReadAll(f)
	if err != nil {
		t.Fatal(err)
	}
	sheet := string(b)
	if strings.Count(sheet, "<row ") != 5 || strings.Contains(sheet, "SECRET") {
		t.Fatal(sheet)
	}
	for _, s := range []string{"PT1-ТЕГ", "PT1_P", "PLC1", "%IW4", "PT2", "Подача", "4-20 mA", "Расход", "2-провод"} {
		if !strings.Contains(sheet, s) {
			t.Fatal(s, sheet)
		}
	}
}

func TestProjectSignalsPDF(t *testing.T) {
	db, call := signalWorkspaceFixture(t)
	call("GET", "1/signals/export?format=invalid", "", 400)
	if _, err := db.Exec("UPDATE assignments SET quantity=10001 WHERE reference_id=10"); err != nil {
		t.Fatal(err)
	}
	call("GET", "1/signals/export?format=pdf", "", 422)
	if exec.Command("python3", "-c", "import fitz").Run() != nil {
		t.Skip("python3 with PyMuPDF required")
	}
	if _, err := db.Exec(`UPDATE assignments SET quantity=1 WHERE reference_id=10;
 INSERT INTO signal_loops(project_id,reference_id,signal_id,ordinal,plc,variable,address)
 VALUES(1,10,1,1,'PLC1','PT1_P','%IW4'),(2,20,2,1,'PLC2','SECRET','%IW8')`); err != nil {
		t.Fatal(err)
	}
	data := call("GET", "1/signals/export?format=pdf", "", 200)
	cmd := exec.Command("python3", "-c", `import sys,fitz
doc=fitz.open(stream=sys.stdin.buffer.read(),filetype="pdf")
sys.stdout.buffer.write(''.join(p.get_text() for p in doc).encode())`)
	cmd.Stdin = bytes.NewReader(data)
	text, err := cmd.Output()
	if err != nil || !bytes.Contains(text, []byte("PT1_P")) || bytes.Contains(text, []byte("SECRET")) {
		t.Fatal(string(text), err)
	}
}

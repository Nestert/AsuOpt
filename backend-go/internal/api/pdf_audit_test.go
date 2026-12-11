package api

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"
)

func TestPdfAuditRowsAreBoundedBySheetAndDesignation(t *testing.T) {
	refs := []auditReference{
		{ID: 1, Tag: "IN-01-PT", Kind: "Датчик давления", Value: "0–1,6 МПа", PLC: "ПЛК-01"},
		{ID: 2, Tag: "IN-01-XV", Kind: "Клапан", Value: "DN 80", PLC: "ПЛК-01", IsValve: true},
		{ID: 3, Tag: "IN-01-FT"}, {ID: 4, Tag: "in-01-ft"},
	}
	pdf := extractedPDF{PageCount: 3, Pages: []extractedPage{
		{1, "Позиция\nУстройство\nДиапазон / DN\nПЛК\nIN-01-PT\nДатчик давления\n0–1,0 МПа\nПЛК-01\nIN-01-XV\nНасос\nDN 100\nПЛК-02\nIN-01-FT\nРасходомер\n0–100 м³/ч\nПЛК-01\nIN-01-PT2\nДатчик давления\n0–1,6 МПа\nПЛК-01"},
		{2, "IN-01-PT\nДатчик давления"},
		{3, "IN-01-XV\nКлапан\nDN 80\nПЛК-01\nIN-01-XV\nКлапан\nDN 80\nПЛК-01"},
	}}
	rows := auditRows(pdf, refs)
	if len(rows) != 6 {
		t.Fatalf("unexpected rows: %+v", rows)
	}
	for i, status := range []string{"different", "different", "ambiguous", "unknown", "incomplete", "ambiguous"} {
		if rows[i].Status != status || rows[i].Selectable {
			t.Errorf("row %d want %s: %+v", i, status, rows[i])
		}
	}
	if len(rows[0].Differences) != 1 || rows[0].Differences[0].PDF != "0–1,0 МПа" || rows[0].Differences[0].Registry != "0–1,6 МПа" || len(rows[1].Differences) != 3 {
		t.Fatalf("wrong comparison: %+v", rows)
	}
}

func TestPdfAuditIncompleteRowsCannotConsumeUnknownTags(t *testing.T) {
	refs := []auditReference{{ID: 1, Tag: "PT-1", Kind: "Sensor", Value: "1 bar", PLC: "PLC-1"}}
	pdf := extractedPDF{PageCount: 1, Pages: []extractedPage{
		{1, "PT-1\nSensor\nPT-123\nSensor\n1 bar\nPLC-1"},
	}}
	rows := auditRows(pdf, refs)
	if len(rows) != 2 || rows[0].Status != "incomplete" || rows[1].Tag != "PT-123" || rows[1].Status != "unknown" {
		t.Fatalf("row crossed into an unknown device: %+v", rows)
	}
}

// Run through the pilot router, the actual PyMuPDF worker and a disposable SQLite database.
func TestPdfAuditConfirmOnlySelectedCurrentProjectLinks(t *testing.T) {
	if exec.Command("python3", "-c", "import fitz").Run() != nil {
		t.Skip("python3 with PyMuPDF required")
	}
	root := t.TempDir()
	path := "uploads/documents/test.pdf"
	if e := os.MkdirAll(filepath.Dir(filepath.Join(root, path)), 0700); e != nil {
		t.Fatal(e)
	}
	script := `import fitz,sys
doc=fitz.open()
for tag in ("PT-1","PT-2"):
    page=doc.new_page()
    page.insert_text((40,40),tag+"\nSensor\n1 bar\nPLC-1\nPT-3\nValve\nDN 80\nPLC-1")
doc.new_page()
doc.save(sys.argv[1])`
	if out, e := exec.Command("python3", "-c", script, filepath.Join(root, path)).CombinedOutput(); e != nil {
		t.Fatal(e, string(out))
	}
	sum, e := fileDigest(root, path)
	if e != nil {
		t.Fatal(e)
	}
	db, e := sql.Open("sqlite3", ":memory:")
	if e != nil {
		t.Fatal(e)
	}
	defer db.Close()
	db.SetMaxOpenConns(1)
	run := func(query string, args ...any) {
		t.Helper()
		if _, e := db.Exec(query, args...); e != nil {
			t.Fatal(e)
		}
	}
	run(`
CREATE TABLE users(id INTEGER,username,email,role,is_active);
INSERT INTO users VALUES(9,'user','user@test','user',1);
CREATE TABLE projects(id INTEGER,status);
INSERT INTO projects VALUES(1,'active'),(2,'active');
CREATE TABLE documents(id INTEGER, project_id INTEGER,name);
INSERT INTO documents VALUES(3,1,'Doc');
CREATE TABLE document_versions(id INTEGER,document_id INTEGER,version_number INTEGER,filename,storage_path,mime_type,file_size,change_comment,uploaded_by,created_at);
INSERT INTO document_versions(id,document_id,version_number,filename,storage_path) VALUES(4,3,1,'test.pdf','uploads/documents/test.pdf'),(5,3,2,'test.pdf','uploads/documents/test.pdf');
CREATE TABLE pilot_files(version_id INTEGER,sha256);
CREATE TABLE device_references(id INTEGER,project_id INTEGER,posDesignation,deviceType,plcType,revision INTEGER,description,parentSystem,systemCode,exVersion,updatedAt);
INSERT INTO device_references(id,project_id,posDesignation,deviceType,plcType,revision) VALUES
(10,1,'PT-1','Sensor','PLC-1',2),(11,1,'PT-2','Sensor','PLC-1',1),(12,2,'PT-3','Valve','PLC-1',1);
CREATE TABLE kips(id INTEGER,project_id INTEGER,deviceReferenceId INTEGER,measuringLimits,plc);
INSERT INTO kips VALUES(1,1,10,'1 bar','PLC-1'),(2,1,11,'1 bar','PLC-1');
CREATE TABLE zras(id INTEGER,project_id INTEGER,deviceReferenceId INTEGER,nominalDiameter,plc);
INSERT INTO zras VALUES(3,2,12,'DN 80','PLC-1');
CREATE TABLE signals(id INTEGER,name,type);
CREATE TABLE assignments(project_id INTEGER,reference_id INTEGER,signal_id INTEGER,quantity INTEGER);
CREATE TABLE drawing_links(project_id INTEGER,reference_id INTEGER,version_id INTEGER,page INTEGER,PRIMARY KEY(reference_id,version_id,page));
INSERT INTO drawing_links VALUES(1,10,4,1);
CREATE TABLE device_history(project_id INTEGER,reference_id INTEGER,actor INTEGER,before_data,after_data);`)
	run("INSERT INTO pilot_files VALUES(4,?),(5,?)", sum, sum)
	s := Server{DB: db, Pilot: true, Edit: true, FixtureRoot: root, PDFWorker: filepath.Join("..", "..", "..", "server", "src", "workers", "worker.py"), Secret: []byte("test")}
	handler := s.Handler()
	token, e := jwt.NewWithClaims(jwt.SigningMethodHS256, jwt.MapClaims{"id": 9, "exp": time.Now().Add(time.Hour).Unix()}).SignedString(s.Secret)
	if e != nil {
		t.Fatal(e)
	}
	call := func(project, version int, body string, want int) string {
		t.Helper()
		path := fmt.Sprintf("/api/v2/projects/%d/pdf-audit/%d", project, version)
		method := "GET"
		if body != "" {
			method = "POST"
			path += "/confirm"
		}
		req := httptest.NewRequest(method, path, strings.NewReader(body))
		req.Header.Set("Authorization", "Bearer "+token)
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, req)
		if w.Code != want {
			t.Fatalf("status %d want %d: %s", w.Code, want, w.Body.String())
		}
		return w.Body.String()
	}
	type report struct {
		Token   string
		Current bool
		Rows    []struct {
			Page, ReferenceId  int
			Status             string
			Selectable, Linked bool
		}
		Warnings []string
	}
	read := func(id int) report {
		t.Helper()
		var data report
		if e := json.Unmarshal([]byte(call(1, id, "", 200)), &data); e != nil {
			t.Fatal(e)
		}
		return data
	}
	post := func(token string, links string) string {
		return fmt.Sprintf(`{"token":"%s","links":[%s]}`, token, links)
	}
	const first = `{"referenceId":10,"page":1}`
	current := read(5)
	if !current.Current || len(current.Rows) != 4 || current.Rows[0].ReferenceId != 10 || !current.Rows[0].Selectable || current.Rows[1].Status != "unknown" || current.Rows[1].ReferenceId != 0 || current.Rows[2].Page != 2 || len(current.Warnings) == 0 {
		t.Fatalf("wrong project matches: %+v", current)
	}
	call(2, 5, "", 404)
	old := read(4)
	if old.Current || old.Rows[0].Selectable || !old.Rows[0].Linked {
		t.Fatalf("old row: %+v", old)
	}
	call(1, 4, post(old.Token, first), 409)
	call(1, 5, post(current.Token, first+`,{"referenceId":12,"page":1}`), 400)
	call(1, 5, post(current.Token, `{"referenceId":10,"page":2}`), 400)
	call(1, 5, post(current.Token, first+","+first), 400)
	run("UPDATE pilot_files SET sha256='mismatch' WHERE version_id=5")
	call(1, 5, post(current.Token, first), 409)
	run("UPDATE pilot_files SET sha256=? WHERE version_id=5", sum)
	run("INSERT INTO document_versions(id,document_id,version_number,filename) VALUES(6,3,3,'new.docx')")
	call(1, 5, post(current.Token, first), 409)
	run("DELETE FROM document_versions WHERE id=6")
	run("UPDATE device_references SET revision=3 WHERE id=10")
	call(1, 5, post(current.Token, first), 409)
	fresh := read(5)
	call(1, 5, post(fresh.Token, first), 200)
	call(1, 5, post(fresh.Token, first), 409)
	for _, q := range []string{
		"SELECT count(*) FROM drawing_links WHERE reference_id=10 AND version_id=5 AND page=1",
		"SELECT count(*) FROM drawing_links WHERE version_id<>5 OR reference_id<>10",
		"SELECT count(*) FROM device_references WHERE id=10 AND revision=4 AND deviceType='Sensor'",
		"SELECT count(*) FROM device_history WHERE actor=9 AND reference_id=10 AND json_array_length(before_data,'$.links')=1 AND json_array_length(after_data,'$.links')=2",
	} {
		var n int
		if e := db.QueryRow(q).Scan(&n); e != nil || n != 1 {
			t.Fatalf("%s got %d %v", q, n, e)
		}
	}
}

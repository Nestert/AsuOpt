package api

import (
	"bytes"
	"encoding/csv"
	"encoding/json"
	"mime/multipart"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"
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
	get := func(path string, status int) *httptest.ResponseRecorder {
		t.Helper()
		r := httptest.NewRequest("GET", "/api/v2/projects/1/import/"+path, nil)
		r.Header.Set("Authorization", "Bearer "+token)
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		if w.Code != status {
			t.Fatalf("%s got %d want %d: %s", path, w.Code, status, w.Body.String())
		}
		return w
	}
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
	get("schema?kind=kip", 403)
	get("template?kind=kip&variant=minimal", 403)
	exec("UPDATE users SET role='admin'")
	get("schema?kind=assign", 400)
	get("template?kind=kip&variant=unknown", 400)
	for _, tc := range []struct {
		kind, minimal string
		total         int
	}{
		{"kip", "Позиционное обозначение ОТХ;Тип прибора", 24},
		{"zra", "Позиция запорной арматуры", 31},
		{"signals", "Категория;Вид сигнала;Описание сигнала", 5},
	} {
		var schema struct {
			Fields []struct {
				Key, Label, Format, Example string
				Required                    bool
				Aliases                     []string
			}
		}
		if e := json.Unmarshal(get("schema?kind="+tc.kind, 200).Body.Bytes(), &schema); e != nil || len(schema.Fields) != tc.total {
			t.Fatalf("%s schema: %v %v", tc.kind, schema, e)
		}
		for _, variant := range []string{"minimal", "full"} {
			w := get("template?kind="+tc.kind+"&variant="+variant, 200)
			raw := w.Body.String()
			if !strings.HasPrefix(w.Header().Get("Content-Type"), "text/csv") || !strings.HasPrefix(w.Header().Get("Content-Disposition"), "attachment") ||
				!strings.HasPrefix(raw, "\ufeff") || !strings.HasSuffix(raw, "\r\n") || strings.Count(raw, "\n") != 1 {
				t.Fatalf("expected empty downloadable template, got %v %q", w.Header(), raw)
			}
			if variant == "minimal" && raw != "\ufeff"+tc.minimal+"\r\n" {
				t.Fatal(raw)
			}
			r := csv.NewReader(strings.NewReader(strings.TrimPrefix(raw, "\ufeff")))
			r.Comma = ';'
			headers, err := r.Read()
			if err != nil {
				t.Fatal(err)
			}
			example := []string{}
			for _, field := range schema.Fields {
				if !field.Required && variant == "minimal" {
					continue
				}
				if len(example) >= len(headers) || headers[len(example)] != field.Label || field.Example == "" || field.Format == "" || len(field.Aliases) == 0 {
					t.Fatalf("%s %s inconsistent field %v", tc.kind, variant, field)
				}
				example = append(example, field.Example)
			}
			if len(example) != len(headers) {
				t.Fatal(headers)
			}
			var b bytes.Buffer
			writer := csv.NewWriter(&b)
			writer.Comma = ';'
			writer.UseCRLF = true
			if e := writer.Write(example); e != nil {
				t.Fatal(e)
			}
			writer.Flush()
			report := call(tc.kind, "preview", raw+b.String(), "", 200)
			if report["added"] != float64(1) || report["invalid"] != float64(0) || len(report["mapping"].(map[string]any)) != len(headers) {
				t.Fatal(report)
			}
		}
	}
	for _, tag := range []string{"Тег", "Тэг", "Позиция", "posDesignation"} {
		if preview := call("kip", "preview", strings.Replace(kip, "Тег", tag, 1), "", 200); preview["added"] != float64(1) {
			t.Fatal(preview)
		}
	}
	if preview := call("kip", "preview", strings.Replace(kip, "Тег", "Неизвестно", 1), "", 200); preview["invalid"] == float64(0) || len(preview["missing"].([]any)) != 1 {
		t.Fatal(preview)
	}
	for _, raw := range []string{"A;A\n1;2", "A;\n1;2", "A;B\n", "A;B\n1;\"bad", "A;\xff\n1;2"} {
		if result := call("kip", "preview", raw, "", 400); !strings.Contains(result["message"].(string), "CSV") {
			t.Fatal(result)
		}
	}
	if preview := call("kip", "preview", kip, `{"description":"Тег","connectionScheme":""}`, 200); len(preview["unused"].([]any)) != 1 || len(preview["shared"].([]any)) != 1 || preview["invalid"] != float64(0) {
		t.Fatal(preview)
	}
	if preview := call("kip", "preview", kip, mapping, 200); preview["added"] != float64(1) || preview["duplicates"] != float64(2) {
		t.Fatal(preview)
	} else {
		match = preview["token"].(string)
		call("kip", "apply", kip, `{"description":"Тег"}`, 409)
		match = ""
	}
	check("SELECT count(*) FROM kips", 0)
	badCSV := kip + "\nPT4;Датчик;A;-1"
	if preview := call("kip", "preview", badCSV, mapping, 200); preview["invalid"] != float64(1) {
		t.Fatal(preview)
	} else if issue := preview["rowErrors"].([]any)[0].(map[string]any); issue["line"] != float64(5) || issue["key"] != "controlPoints" || issue["problem"] == "" || issue["action"] == "" {
		t.Fatal(issue)
	}
	call("kip", "apply", badCSV, mapping, 400)
	check("SELECT count(*) FROM device_references WHERE project_id=1", 2)
	call("kip", "apply", kip, mapping, 200)
	if again := call("kip", "apply", kip, mapping, 200); again["added"] != float64(0) {
		t.Fatal(again)
	}
	check("SELECT count(*) FROM kips WHERE project_id=1 AND controlPoints=2", 1)
	call("zra", "apply", "Позиция запорной арматуры,Конструктивное исполнение,Категория\nV1,Шаровый,a", "", 200)
	check("SELECT count(*) FROM zras WHERE project_id=1 AND designType='Шаровый'", 1)
	check("SELECT count(*) FROM device_references WHERE project_id=1 AND posDesignation='V1' AND deviceType='Запорная арматура'", 1)
	check("SELECT count(*) FROM zras WHERE project_id=1 AND valveType='Неизвестный'", 1)
	signals := "Категория;Вид сигнала;Описание сигнала\nA;ai;Давление"
	if result := call("signals", "preview", signals+"\n\nB;??;Температура\nB;DI\nB;DO;", "", 200); result["invalid"] != float64(3) {
		t.Fatal(result)
	} else {
		for i, key := range []string{"signalType", "", "description"} {
			issue := result["rowErrors"].([]any)[i].(map[string]any)
			if issue["line"] != float64(4+i) || issue["key"] != key || issue["action"] == "" {
				t.Fatal(issue)
			}
		}
	}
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

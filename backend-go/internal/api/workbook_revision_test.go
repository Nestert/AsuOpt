package api

import (
	"archive/zip"
	"bytes"
	"fmt"
	"strings"
	"testing"
)

func revisionInput(t *testing.T, tag, group string) [][]byte {
	t.Helper()
	var buf bytes.Buffer
	w := zip.NewWriter(&buf)
	for path, xml := range map[string]string{
		"xl/workbook.xml":            `<workbook><sheets><sheet name="Оборудование" id="a"/><sheet name="Группы сигналов" id="b"/></sheets></workbook>`,
		"xl/_rels/workbook.xml.rels": `<Relationships><Relationship Id="a" Target="equipment.xml"/><Relationship Id="b" Target="group.xml"/></Relationships>`,
		"xl/equipment.xml":           fmt.Sprintf(`<worksheet><sheetData><row r="2"><c r="A2" t="str"><v>01</v></c><c r="F2" t="str"><v>%s</v></c><c r="H2" t="str"><v>Датчик</v></c><c r="I2" t="str"><v>КИП</v></c><c r="J2" t="str"><v>%s</v></c><c r="K2" t="str"><v>ПЛК1</v></c></row></sheetData></worksheet>`, tag, group),
		"xl/group.xml":               `<worksheet><sheetData><row r="2"><c r="A2" t="str"><v>S</v></c><c r="B2" t="str"><v>Ток</v></c><c r="C2" t="str"><v>AI</v></c><c r="F2" t="str"><v>&lt;отд&gt;_&lt;обор&gt;_PV</v></c></row></sheetData></worksheet>`,
	} {
		f, e := w.Create(path)
		if e != nil {
			t.Fatal(e)
		}
		if _, e = f.Write([]byte(xml)); e != nil {
			t.Fatal(e)
		}
	}
	if err := w.Close(); err != nil {
		t.Fatal(err)
	}
	return [][]byte{buf.Bytes()}
}
func revise(t *testing.T, call workbookCall, files [][]byte, accept ...string) record {
	t.Helper()
	opts := map[string]string{"acknowledge": "yes", "reserve": "35"}
	p := call("preview", files, opts, "", 200)
	var keys []string
	for _, x := range p["changes"].([]any) {
		k := x.(record)["key"].(string)
		for _, a := range accept {
			if strings.HasPrefix(k, a) {
				keys = append(keys, k)
			}
		}
	}
	opts["accept"] = encodeJSON(keys)
	call("apply", files, opts, p["token"].(string), 200)
	return p
}
func TestWorkbookRenameAndRetirement(t *testing.T) {
	db, call := workbookFixture(t)
	get := func(query string) string {
		var x string
		if err := db.QueryRow(query).Scan(&x); err != nil {
			t.Fatal(err)
		}
		return x
	}
	revise(t, call, revisionInput(t, "01-A", "S"))
	if got := call("get", nil, nil, "", 200)["reserve"]; got != float64(35) {
		t.Error("reserve", got)
	}
	p := revise(t, call, revisionInput(t, "01-B", "S"), "ref:", "loop:")
	if got := get("SELECT tag FROM signal_loops"); got != "01_B_PV" {
		t.Error("renamed loop", got, p["changes"])
	}
	if get("SELECT count(*) FROM device_references") != "1" {
		t.Error("extra device")
	}
	removed := revisionInput(t, "01-B", "—")
	revise(t, call, removed)
	if get("SELECT count(*) FROM signal_loops") != "1" {
		t.Error("removed without consent")
	}
	revise(t, call, removed, "remove:")
	if get("SELECT count(*) FROM signal_loops") != "0" {
		t.Error("lost removal decision after skipped removal")
	}
	if !strings.Contains(get("SELECT before_data FROM device_history ORDER BY id DESC LIMIT 1"), "01_B_PV") {
		t.Error("previous passport lost")
	}
}
func TestWorkbookExistingAssignment(t *testing.T) {
	db, call := workbookFixture(t)
	_, err := db.Exec(`INSERT INTO device_references(id,project_id,posDesignation,deviceType,createdAt,updatedAt) VALUES(81,1,'01-A','КИП','','');
 INSERT INTO signals(id,project_id,name,type,createdAt,updatedAt) VALUES(55,1,'S · Ток','AI','','');
 INSERT INTO project_signals(project_id,signal_id) VALUES(1,55);
 INSERT INTO assignments VALUES(1,81,55,1);`)
	if err != nil {
		t.Fatal(err)
	}
	files := revisionInput(t, "01-A", "S")
	revise(t, call, files)
	var n int
	db.QueryRow("SELECT count(*) FROM signal_loops").Scan(&n)
	if n != 0 {
		t.Error("manual loop overwritten")
	}
	revise(t, call, files, "loop:")
	db.QueryRow("SELECT count(*) FROM signal_loops").Scan(&n)
	if n != 1 {
		t.Error("manual loop not adopted")
	}
}
func TestWorkbookExConflict(t *testing.T) {
	db, call := workbookFixture(t)
	b, e := makeXLSX("КИП", []sheetColumn{{"Тэг", 12}, {"Тип прибора", 15}, {"Ex-исполнение", 14}}, [][]any{{"T", "Тип", "A"}}, true)
	if e != nil {
		t.Fatal(e)
	}
	revise(t, call, [][]byte{b})
	if _, e = db.Exec("UPDATE kips SET exVersion='B'"); e != nil {
		t.Fatal(e)
	}
	r := call("preview", [][]byte{b}, nil, "", 200)
	if !strings.Contains(encodeJSON(r["changes"]), "conflict") {
		t.Fatal("independent Ex not checked")
	}
}

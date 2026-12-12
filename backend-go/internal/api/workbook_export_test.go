package api

import (
	"bytes"
	"reflect"
	"testing"

	eng "github.com/Nestert/AsuOpt/backend-go/internal/engineering"
)

func TestWorkbookExportRejectsDamagedSource(t *testing.T) {
	db, call := workbookFixture(t)
	template, err := makeXLSX("Данные", []sheetColumn{{"Тэг", 12}}, [][]any{{"PT-1"}}, false)
	if err != nil {
		t.Fatal(err)
	}
	src := &bookSource{Info: bookInfo{bookOptions: bookOptions{Kind: "kip", Sheet: "Данные"}}}
	if _, err := db.Exec("INSERT INTO workbook_sources VALUES(1,'kip','a.xlsx','invalid',?,?)", template, encodeJSON(src)); err != nil {
		t.Fatal(err)
	}
	call("export", nil, map[string]string{"kind": "kip"}, "", 409)
	if _, err := db.Exec("UPDATE workbook_sources SET checksum=?, profile='zra'", digest(template)); err != nil {
		t.Fatal(err)
	}
	call("export", nil, map[string]string{"kind": "zra"}, "", 409)
	call("get", nil, nil, "", 409)
	src.Items = []sourceItem{{Row: 2, Tag: "PT-1", Values: map[string]string{"project_id": "2"}}}
	if _, err := db.Exec("UPDATE workbook_sources SET profile='kip', model=?", encodeJSON(src)); err != nil {
		t.Fatal(err)
	}
	call("get", nil, nil, "", 409)
	src.Info.Kind = "p7"
	src.Items = nil
	if _, err := db.Exec("UPDATE workbook_sources SET profile='p7', model=?", encodeJSON(src)); err != nil {
		t.Fatal(err)
	}
	call("get", nil, nil, "", 409)
}

func TestWorkbookExportRoundTrip(t *testing.T) {
	db, call := workbookFixture(t)
	data, err := makeXLSX("Арматура", []sheetColumn{{"Тэг", 12}, {"Тип устройства", 20}, {"Описание", 30}, {"Примечание", 18}, {"Внешнее", 20}}, [][]any{{"XV-01\nXS-01", nil, "Кран", "старое", "не менять"}}, true)
	if err != nil {
		t.Fatal(err)
	}
	export := func() []byte { return call("export", nil, map[string]string{"kind": "zra"}, "", 200)["data"].([]byte) }
	opts := map[string]string{"options": `[{"kind":"zra","mapping":{"description":3,"note":4},"primary":{"2":"XV-01"}}]`, "acknowledge": "yes"}
	preview := call("preview", [][]byte{data}, opts, "", 200)
	call("apply", [][]byte{data}, opts, preview["token"].(string), 200)
	if !bytes.Equal(data, export()) {
		t.Fatal("export rewrote unchanged defaults or aliases")
	}
	if _, err := db.Exec(`UPDATE device_references SET posDesignation='XV-02',description='=text' WHERE project_id=1;
 UPDATE zras SET note='новое' WHERE project_id=1;
 INSERT INTO device_references(id,posDesignation,deviceType,description,project_id,createdAt,updatedAt) VALUES(500,'XV-01','other','other',2,'','');
 INSERT INTO workbook_refs(project_id,tag,reference_id) VALUES(2,'XV-01',500)`); err != nil {
		t.Fatal(err)
	}
	b, err := eng.ReadBook(export())
	if err != nil {
		t.Fatal(err)
	}
	if got := b.Sheets[0].Rows[2]; !reflect.DeepEqual(got, []string{"XV-02\nXS-01", "", "=text", "новое", "не менять"}) {
		t.Errorf("row %q", got)
	}
	var original []byte
	if err := db.QueryRow("SELECT original FROM workbook_sources WHERE project_id=1 AND profile='zra'").Scan(&original); err != nil || !bytes.Equal(data, original) {
		t.Fatal("stored template changed", err)
	}
	call("export", nil, map[string]string{"kind": "kip"}, "", 404)
	call("export", nil, map[string]string{"kind": "../zra"}, "", 400)
	if _, err := db.Exec("UPDATE users SET role='user'"); err != nil {
		t.Fatal(err)
	}
	call("export", nil, map[string]string{"kind": "zra"}, "", 403)
}

func TestWorkbookExportUniversalSignals(t *testing.T) {
	db, call := workbookFixture(t)
	data, err := makeXLSX("Сигналы", []sheetColumn{{"Категория", 12}, {"Вид сигнала", 12}, {"Описание сигнала", 30}, {"Напряжение", 20}}, [][]any{{"Давление", "ai", "Измерение", "24 В"}}, true)
	if err != nil {
		t.Fatal(err)
	}
	opts := map[string]string{"options": `[{"kind":"signals"}]`, "acknowledge": "yes"}
	preview := call("preview", [][]byte{data}, opts, "", 200)
	call("apply", [][]byte{data}, opts, preview["token"].(string), 200)
	if _, err := db.Exec("UPDATE signals SET voltage='12 В', description='Проверка' WHERE project_id=1"); err != nil {
		t.Fatal(err)
	}
	b, err := eng.ReadBook(call("export", nil, map[string]string{"kind": "signals"}, "", 200)["data"].([]byte))
	if err != nil {
		t.Fatal(err)
	}
	if got := b.Sheets[0].Rows[2]; !reflect.DeepEqual(got, []string{"Давление", "ai", "Проверка", "12 В"}) {
		t.Errorf("row %q", got)
	}
}

func TestWorkbookAliasLineBreaks(t *testing.T) {
	sheet := &eng.Sheet{Name: "КИП", Rows: map[int][]string{2: {"X1\r\nX2\r\nX3"}}}
	it := sourceItem{Tag: "X2", Row: 2, Aliases: []string{"X1", "X3"}, Values: map[string]string{"posDesignation": "X2"}}
	src := &bookSource{Info: bookInfo{bookOptions: bookOptions{Kind: "kip", Sheet: "КИП", Mapping: map[string]int{"posDesignation": 1}}}, Items: []sourceItem{it}}
	model := bookSet{"kip": {src: src}}.model(newWorkbookReport())
	live := &bookLive{refs: map[string]record{"X2": {"posDesignation": "X4"}}}
	patches := workbookPatches(&eng.Book{Sheets: []*eng.Sheet{sheet}}, src, model, live)
	if got := patches["КИП"]["A2"]; got != "X1\r\nX4\r\nX3" {
		t.Fatalf("changed the alias structure: %q", got)
	}
}

func TestWorkbookP7ExportPreservesOwnershipAndCalculatedCells(t *testing.T) {
	e := eng.Equipment{Tag: "PT-1", Row: 3, Name: "Имя П7", Cabinet: "C1", Group: "G"}
	d1 := eng.Definition{Row: 5, Name: "Старт", Group: "G", Type: "DO", Description: "Запуск"}
	d2 := eng.Definition{Row: 6, Name: "Работа", Group: "G", Type: "DI"}
	src := &bookSource{Info: bookInfo{bookOptions: bookOptions{Kind: "p7", Sheet: "Оборудование"}}, P7: &eng.P7{Equipment: []eng.Equipment{e}, Definitions: []eng.Definition{d1, d2}, Signals: []eng.Signal{{Owner: e.Tag, DefinitionRow: 5}, {Owner: e.Tag, DefinitionRow: 6}}}}
	deviceList := &bookSource{Info: bookInfo{bookOptions: bookOptions{Kind: "list-kip"}}, Items: []sourceItem{{Tag: e.Tag, Values: map[string]string{"description": "Название из перечня", "deviceType": "Манометр"}}}}
	model := bookSet{"p7": {src: src}, "list-kip": {src: deviceList}}.model(newWorkbookReport())
	eq := &eng.Sheet{Name: "Оборудование", Rows: map[int][]string{3: {5: e.Tag, 7: e.Name, 10: e.Cabinet}}, Formulas: map[string]bool{"F3": true}}
	groups := &eng.Sheet{Name: "Группы сигналов", Rows: map[int][]string{5: {1: d1.Name, 2: d1.Type, 15: d1.Description}, 6: {1: d2.Name, 2: d2.Type}}}
	template := &eng.Book{Sheets: []*eng.Sheet{eq, groups}}
	k1, k2 := definitionKey(d1), definitionKey(d2)
	live := &bookLive{refs: map[string]record{e.Tag: {"description": "Название из перечня", "posDesignation": "PT-2", "deviceType": "Манометр"}}, signals: map[string]record{k1: {"name": model.signals[k1].name, "type": "DO", "description": "Обновлено"}}, loops: map[occurrence]record{{e.Tag, k1}: {"cabinet": "C2", "quantity": int64(1)}, {e.Tag, k2}: {"cabinet": "C3", "quantity": int64(1)}}}
	patch := workbookPatches(template, src, model, live)
	if !reflect.DeepEqual(patch, map[string]map[string]string{"Группы сигналов": {"P5": "Обновлено"}}) {
		t.Fatalf("overwrote device list data, formula or mixed cabinets: %v", patch)
	}
	live.loops[occurrence{e.Tag, k2}]["cabinet"] = "C2"
	live.refs[e.Tag]["description"] = "Изменено"
	patch = workbookPatches(template, src, model, live)
	if !reflect.DeepEqual(patch["Оборудование"], map[string]string{"K3": "C2", "H3": "Изменено"}) {
		t.Fatalf("missing edits: %v", patch)
	}
}

package engineering

import (
	"archive/zip"
	"bytes"
	"fmt"
	"io"
	"os"
	"reflect"
	"strings"
	"testing"
	"time"
)

const testSheet = `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<sheetData>
<row r="1"><c r="B1" t="s"><v>0</v></c></row>
<row r="2"><c r="B2" t="inlineStr"><is><t>Тип</t></is></c><c r="C2" t="s"><v>1</v></c></row>
<row r="7" hidden="1"><c r="A7" t="s" s="12"><v>0</v></c><c r="C7" s="1"><v>42</v></c><c r="D7" s="8"/><c r="E7"><f>C7*2</f><v>84</v></c></row>
<row r="8"><c r="A8" t="str"><f t="array" ref="A8:C9">ignored()</f><v>09</v></c><c r="C8" t="str"><v/></c></row>
<row r="9"><c r="B9"><v>4</v></c><c r="D9" t="str"><f>""</f><v/></c><c r="E9"><f>1</f></c><c r="F9"><f>2</f><v/></c><c r="G9" t="e"><f>1/0</f><v>#DIV/0!</v></c></row>
<row r="10" hidden="true"><c r="A10" s="123"/></row>
<row r="1048576" ht="42" customHeight="1"/>
</sheetData><mergeCells count="1"><mergeCell ref="B1:C1"/></mergeCells>
</worksheet>`

func xlsxFixture(t *testing.T, sheet string) []byte {
	t.Helper()
	var b bytes.Buffer
	w := zip.NewWriter(&b)
	for name, content := range map[string]string{
		"xl/workbook.xml":            `<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Лист 1" sheetId="77" r:id="special"/></sheets></workbook>`,
		"xl/_rels/workbook.xml.rels": `<Relationships><Relationship Id="special" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="/xl/worksheets/custom.xml"/></Relationships>`,
		"xl/sharedStrings.xml":       `<sst><si><r><t>Пре</t></r><r><t>дел</t></r><rPh><t>ignore</t></rPh></si><si><t>Тип</t></si></sst>`,
		"xl/worksheets/custom.xml":   sheet,
		"xl/styles.xml":              `<styleSheet/>`,
		"xl/media/image1.png":        "\x00binary",
	} {
		f, err := w.Create(name)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := io.WriteString(f, content); err != nil {
			t.Fatal(err)
		}
	}
	if err := w.Close(); err != nil {
		t.Fatal(err)
	}
	return b.Bytes()
}

func TestXLSXRead(t *testing.T) {
	book, err := ReadBook(xlsxFixture(t, testSheet))
	if err != nil {
		t.Fatal(err)
	}
	s := book.Sheets[0]
	if s.Name != "Лист 1" || s.Hidden != 1 || len(s.Rows) != 5 {
		t.Fatalf("sheet %q, hidden %d, rows %d", s.Name, s.Hidden, len(s.Rows))
	}
	for row, want := range map[int][]string{1: {"", "Предел", "Предел"}, 2: {"", "Тип", "Тип"}, 7: {"Предел", "", "42", "", "84"}} {
		if !reflect.DeepEqual(s.Rows[row], want) {
			t.Errorf("row %d: %q", row, s.Rows[row])
		}
	}
	if s.Rows[8][0] != "09" || s.Rows[9][1] != "4" || !s.Formulas["C9"] || !s.Formulas["E7"] || s.Formulas["C7"] || !reflect.DeepEqual(s.Missing, []string{"E9", "F9", "G9"}) {
		t.Fatalf("formula handling: %v %v", s.Formulas, s.Missing)
	}
}

func unpackXLSX(t *testing.T, raw []byte) map[string]string {
	t.Helper()
	z, err := zip.NewReader(bytes.NewReader(raw), int64(len(raw)))
	if err != nil {
		t.Fatal(err)
	}
	m := map[string]string{}
	for _, f := range z.File {
		r, err := f.Open()
		if err != nil {
			t.Fatal(err)
		}
		data, err := io.ReadAll(r)
		r.Close()
		if err != nil {
			t.Fatal(err)
		}
		m[f.Name] = string(data)
	}
	return m
}

func TestXLSXPatch(t *testing.T) {
	raw := xlsxFixture(t, testSheet)
	noChange, err := PatchBook(raw, nil)
	if err != nil || !bytes.Equal(raw, noChange) {
		t.Fatal("unchanged workbook not identical", err)
	}
	value := " =1+2 & <tag>\n"
	out, err := PatchBook(raw, map[string]map[string]string{"Лист 1": {"A7": value, "B7": "009", "C7": "2.5", "D7": "007", "F7": "end", "A10": "new"}})
	if err != nil {
		t.Fatal(err)
	}
	original, updated := unpackXLSX(t, raw), unpackXLSX(t, out)
	for name, before := range original {
		if name != "xl/worksheets/custom.xml" && before != updated[name] {
			t.Errorf("modified %s", name)
		}
	}
	sheet := updated["xl/worksheets/custom.xml"]
	for _, literal := range []string{`s="12"`, `s="8"`, `<v>2.5</v>`, `<f>C7*2</f><v>84</v>`, `<mergeCell ref="B1:C1"/>`} {
		if !strings.Contains(sheet, literal) {
			t.Errorf("missing %s", literal)
		}
	}
	result, err := ReadBook(out)
	if err != nil {
		t.Fatal(err)
	}
	s := result.Sheets[0]
	if s.Formulas["A7"] || !reflect.DeepEqual(s.Rows[7], []string{value, "009", "2.5", "007", "84", "end"}) || s.Rows[10][0] != "new" {
		t.Fatalf("patch result: %q", s.Rows)
	}
}

func TestXLSXInvalidEdits(t *testing.T) {
	raw := xlsxFixture(t, testSheet)
	for _, coord := range []string{"E7", "C9", "B9", "C1", "NOT_A_CELL", "XFE7", "A123"} {
		if _, err := PatchBook(raw, map[string]map[string]string{"Лист 1": {coord: "unsafe"}}); err == nil {
			t.Errorf("allowed edit at %s", coord)
		}
	}
	if _, err := PatchBook(raw, map[string]map[string]string{"wrong": {"A7": "1"}}); err == nil {
		t.Error("accepted missing sheet")
	}
}

func TestXLSXInvalidInput(t *testing.T) {
	for _, sheet := range []string{
		`<worksheet><sheetData>`,
		`<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>99</v></c></row></sheetData></worksheet>`,
		strings.Replace(testSheet, "A8:C9", "A8:XFD1048576", 1),
		strings.Replace(testSheet, "B1:C1", "A1:XFD1048576", 1),
		strings.Replace(testSheet, "A7", "XFE7", 1),
		strings.Replace(testSheet, "<sheetData>", "<sheetData><x>"+strings.Repeat("<y>", 66)+strings.Repeat("</y>", 66)+"</x>", 1),
		strings.Replace(testSheet, "<v>42</v>", strings.Repeat("<y>", 66)+strings.Repeat("</y>", 66), 1),
		strings.Replace(testSheet, "<sheetData>", "<sheetData></sheetData><sheetData>", 1),
	} {
		if _, err := ReadBook(xlsxFixture(t, sheet)); err == nil {
			t.Errorf("accepted invalid sheet %.90s", sheet)
		}
	}
	if _, err := ReadBook([]byte("not zip")); err == nil {
		t.Fatal("invalid zip accepted")
	}
}

func TestXLSXRepeatedTextBudget(t *testing.T) {
	// A small XML document can expand to gigabytes through merged labels.
	sheet := strings.Replace(testSheet, "B1:C1", "B1:XFD1", 1)
	sheet = strings.Replace(sheet, `<c r="B1" t="s"><v>0</v>`, `<c r="B1" t="inlineStr"><is><t>`+strings.Repeat("x", 10000)+`</t></is>`, 1)
	if _, err := ReadBook(xlsxFixture(t, sheet)); err == nil {
		t.Error("accepted oversized expanded values")
	}
}

func TestXLSXFormattedTail(t *testing.T) {
	var rows strings.Builder
	for i := 11; i <= 30000; i++ {
		fmt.Fprintf(&rows, `<row r="%d" ht="15" customHeight="1"/>`, i)
	}
	sheet := strings.Replace(testSheet, "\n"+`<row r="1048576" ht="42" customHeight="1"/>`+"\n", rows.String(), 1)
	raw := xlsxFixture(t, sheet)
	changed, err := PatchBook(raw, map[string]map[string]string{"Лист 1": {"B30000": "last"}})
	if err != nil {
		t.Fatal(err)
	}
	book, err := ReadBook(changed)
	if err != nil {
		t.Fatal(err)
	}
	if got := book.Sheets[0].Rows[30000]; !reflect.DeepEqual(got, []string{"", "last"}) {
		t.Errorf("tail data: %q", got)
	}
}

func TestXLSXLocalBooks(t *testing.T) {
	for _, tc := range []struct {
		env, sheet, editable, protected string
		count                           int
	}{
		{"ASUOPT_KIP_TEST_FILE", "Перечень КИП", "D4", "F4", 4},
		{"ASUOPT_ZRA_TEST_FILE", "Перечень ЗРА", "D4", "F4", 4},
		{"ASUOPT_P7_TEST_FILE", "Сигналы (авто)", "R1", "R1316", 13},
	} {
		t.Run(tc.sheet, func(t *testing.T) {
			filename := os.Getenv(tc.env)
			if filename == "" {
				t.Skipf("set %s for read-only local check", tc.env)
			}
			raw, err := os.ReadFile(filename)
			if err != nil {
				t.Fatal(err)
			}
			start := time.Now()
			book, err := ReadBook(raw)
			if err != nil {
				t.Fatal(err)
			}
			t.Log("parse", time.Since(start))
			if len(book.Sheets) != tc.count {
				t.Fatalf("%d sheets", len(book.Sheets))
			}
			var found *Sheet
			for _, s := range book.Sheets {
				if s.Name == tc.sheet {
					found = s
				}
			}
			if found == nil || !found.Formulas[tc.protected] || len(found.Missing) != 0 {
				t.Fatal("sheet or cached formula missing")
			}
			if tc.count == 13 {
				if len(found.Rows) != 1316 || len(found.Formulas) != 1315*18 {
					t.Fatal("invalid P7 array")
				}
				for i := 2; i <= 1316; i++ {
					if len(found.Rows[i]) < 18 || found.Rows[i][17] == "" {
						t.Fatalf("no owner at R%d", i)
					}
				}
			}
			if _, err := PatchBook(raw, map[string]map[string]string{tc.sheet: {tc.protected: "reject"}}); err == nil {
				t.Fatal("edited calculated value")
			}
			changes := map[string]map[string]string{tc.sheet: {tc.editable: "test"}}
			if tc.count == 13 {
				changes["Оборудование"] = map[string]string{"H4": "test"}
			}
			changed, err := PatchBook(raw, changes)
			if err != nil {
				t.Fatal(err)
			}
			updated, err := ReadBook(changed)
			if err != nil {
				t.Fatal(err)
			}
			for i, s := range book.Sheets {
				if s.Name == tc.sheet {
					if tc.editable == "R1" {
						s.Rows[1] = append(s.Rows[1], "test")
					} else {
						s.Rows[4][3] = "test"
					}
				}
				if tc.count == 13 && s.Name == "Оборудование" {
					s.Rows[4][7] = "test"
				}
				if !reflect.DeepEqual(s, updated.Sheets[i]) {
					t.Fatalf("unexpected changes: %s", s.Name)
				}
			}
		})
	}
}

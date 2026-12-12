package api

import (
	"fmt"
	"regexp"
	"sort"
	"strconv"
	"strings"
)

// Port of F20 EngineeringExchangePlan. Never infer a PLC address, a data
// type or a variable name from a device designation.
var plcAddress = regexp.MustCompile(`^%?([IEQA])([WD]?)\s*([0-9]{1,12})(?:\.([0-7]))?$`)
var variableName = regexp.MustCompile(`^[a-zA-Z_][a-zA-Z0-9_]{0,63}$`)
var tiaTypes = map[string]string{"BOOL": "Bool", "INT": "Int", "UINT": "UInt", "WORD": "Word", "REAL": "Real", "DINT": "DInt", "UDINT": "UDInt", "DWORD": "DWord"}

type plcTag struct{ Name, Address, Type, Comment string }
type interval struct {
	area              string
	start, end, index int
}

func exchangePlan(rows []record, plc string, size int) ([]plcTag, []record) {
	spans := []interval{}
	names := map[string]int{}
	tags := map[int]plcTag{}
	badRows := map[int]string{}
	for i, r := range rows {
		if !strings.EqualFold(fmt.Sprint(r["plc"]), plc) {
			continue
		}
		tag := fmt.Sprint(r["variable"])
		dt := fmt.Sprint(r["dataType"])
		kind := fmt.Sprint(r["type"])
		if r["nature"] != "physical" || !nonempty(r["channel"]) {
			badRows[i] = "Нет физического канала"
			continue
		}
		if !variableName.MatchString(tag) {
			badRows[i] = "Нужно имя переменной из латинских букв, цифр и подчёркиваний"
		}
		key := strings.ToUpper(tag)
		if j, ok := names[key]; ok {
			badRows[i] = "Повтор имени"
			badRows[j] = "Повтор имени"
		}
		names[key] = i
		parts := plcAddress.FindStringSubmatch(strings.ToUpper(strings.TrimSpace(fmt.Sprint(r["address"]))))
		if parts == nil {
			badRows[i] = "Проверьте адрес"
			continue
		}
		area, width := parts[1], parts[2]
		if area == "E" {
			area = "I"
		} else if area == "A" {
			area = "Q"
		}
		if (kind == "AI" || kind == "DI") != (area == "I") {
			badRows[i] = "Направление не совпадает"
			continue
		}
		offset, err := strconv.Atoi(parts[3])
		if err != nil || offset >= size {
			badRows[i] = "Адрес вне диапазона"
			continue
		}
		bit, _ := strconv.Atoi(parts[4])
		digital := kind == "DI" || kind == "DO"
		bits := 1
		if digital {
			if width != "" || parts[4] == "" {
				badRows[i] = "Нужен битовый адрес"
				continue
			}
			if dt != "BOOL" {
				badRows[i] = "Нужен BOOL"
			}
		} else {
			if width == "" || parts[4] != "" {
				badRows[i] = "Нужен адрес слова или двойного слова"
				continue
			}
			bits = 16
			if width == "D" {
				bits = 32
			}
			if tiaTypes[dt] == "" || dt == "BOOL" || (bits == 16) != (dt == "INT" || dt == "UINT" || dt == "WORD") {
				badRows[i] = "Тип данных не соответствует ширине адреса"
			}
		}
		start := offset*8 + bit
		if start+bits > size*8 {
			badRows[i] = "Адрес вне диапазона"
			continue
		}
		spans = append(spans, interval{area, start, start + bits, i})
		address := "%" + area + width + strconv.Itoa(offset)
		if digital {
			address += "." + parts[4]
		}
		tags[i] = plcTag{tag, address, dt, fmt.Sprintf("%v · %v · %s", r["posDesignation"], r["name"], kind)}
	}
	sort.Slice(spans, func(i, j int) bool {
		if spans[i].area != spans[j].area {
			return spans[i].area < spans[j].area
		}
		return spans[i].start < spans[j].start
	})
	var right interval
	for _, v := range spans {
		if v.area == right.area && v.start < right.end {
			badRows[v.index] = "Пересечение адресов"
			badRows[right.index] = "Пересечение адресов"
			if right.end >= v.end {
				continue
			}
		}
		right = v
	}
	okRows := []plcTag{}
	issues := []record{}
	for i, r := range rows {
		if reason, ok := badRows[i]; ok {
			issues = append(issues, record{"referenceId": r["referenceId"], "signalId": r["signalId"], "ordinal": r["ordinal"], "tag": r["posDesignation"], "name": r["name"], "reason": reason})
		} else if tag, ok := tags[i]; ok {
			okRows = append(okRows, tag)
		}
	}
	return okRows, issues
}

func (a *workspace) exchange() (any, error) {
	q := a.request.URL.Query()
	rows, e := a.filteredLoopExport(true)
	if e != nil {
		return nil, e
	}
	plcs := []string{}
	seen := map[string]bool{}
	unassigned := 0
	for _, row := range rows {
		plc, _ := row["plc"].(string)
		if plc == "" {
			unassigned++
			continue
		}
		if !seen[strings.ToUpper(plc)] {
			plcs = append(plcs, plc)
			seen[strings.ToUpper(plc)] = true
		}
	}
	sort.Strings(plcs)
	plc := q.Get("plc")
	if plc == "" && q.Get("format") == "" {
		return record{"controllers": plcs, "unassigned": unassigned}, nil
	}
	size := map[string]int{"1200": 1024, "1500": 32768}[q.Get("family")]
	if size == 0 || !seen[strings.ToUpper(plc)] {
		return nil, invalid()
	}
	valid, issues := exchangePlan(rows, plc, size)
	token := digest([]byte(encodeJSON([]any{a.project, plc, size, valid, issues})))
	switch q.Get("format") {
	case "":
		return record{"token": token, "issues": issues, "count": len(valid), "tags": valid}, nil
	case "tia", "eplan":
		if token != q.Get("token") {
			return nil, conflict("Назначения изменились. Обновите проверку.")
		}
		if len(valid) == 0 || len(issues) > 0 {
			return nil, conflict("Устраните ошибки в назначениях выбранного ПЛК")
		}
		data, e := plcWorkbook(valid, q.Get("format"))
		return download{q.Get("format") + ".xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", data}, e
	default:
		return nil, invalid()
	}
}

func plcWorkbook(tags []plcTag, format string) ([]byte, error) {
	tia := format == "tia"
	name := "Assignment list"
	headers := []string{"Name", "Data Type", "Logical Address", "Comment"}
	if tia {
		name = "PLCTags"
		headers = []string{"Name", "Path", "Data Type", "Logical Address", "Comment", "Hmi Visible", "Hmi Accessible", "Hmi Writeable"}
	}
	cols := []sheetColumn{}
	for _, h := range headers {
		width := 23
		if h == "Comment" {
			width = 58
		}
		cols = append(cols, sheetColumn{h, width})
	}
	rows := [][]any{}
	for _, t := range tags {
		if tia {
			rows = append(rows, []any{t.Name, "ASUOPT", tiaTypes[t.Type], t.Address, t.Comment, false, false, false})
		} else {
			rows = append(rows, []any{t.Name, t.Type, strings.TrimPrefix(t.Address, "%"), t.Comment})
		}
	}
	return buildWorkbook(name, cols, rows, false, tia)
}

// TIA expects a second worksheet and a workbook property, not a visible
// version cell. Keep the existing literal-string sheet writer for both formats.
func addTiaMetadata(parts []workbookPart) []workbookPart {
	const ns = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/"
	for i, p := range parts {
		var end, extra string
		switch p.name {
		case "[Content_Types].xml":
			end = "</Types>"
			extra = `<Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/docProps/custom.xml" ContentType="application/vnd.openxmlformats-officedocument.custom-properties+xml"/>`
		case "_rels/.rels":
			end = "</Relationships>"
			extra = `<Relationship Id="rIdTiaVersion" Type="` + ns + `custom-properties" Target="docProps/custom.xml"/>`
		case "xl/workbook.xml":
			end = "</sheets>"
			extra = `<sheet name="TagTableProperties" sheetId="2" r:id="rId3"/>`
		case "xl/_rels/workbook.xml.rels":
			end = "</Relationships>"
			extra = `<Relationship Id="rId3" Type="` + ns + `worksheet" Target="worksheets/sheet2.xml"/>`
		default:
			continue
		}
		parts[i].body = strings.Replace(p.body, end, extra+end, 1)
	}
	return append(parts,
		workbookPart{"xl/worksheets/sheet2.xml", `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>
<row r="1"><c r="A1" t="inlineStr"><is><t>Path</t></is></c><c r="B1" t="inlineStr"><is><t>BelongsToUnit</t></is></c><c r="C1" t="inlineStr"><is><t>Accessibility</t></is></c></row>
<row r="2"><c r="A2" t="inlineStr"><is><t>ASUOPT</t></is></c></row></sheetData></worksheet>`},
		workbookPart{"docProps/custom.xml", `<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/custom-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"><property fmtid="{D5CDD505-2E9C-101B-9397-08002B2CF9AE}" pid="2" name="TIA_Version"><vt:lpwstr>1.0</vt:lpwstr></property></Properties>`})
}

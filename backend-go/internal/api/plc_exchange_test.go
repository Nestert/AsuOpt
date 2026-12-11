package api

import (
	"archive/zip"
	"bytes"
	"io"
	"strings"
	"testing"
)

func TestExchangeValidation(t *testing.T) {
	r := func(kind, address, name, dt string) record {
		return record{"nature": "physical", "variable": name, "dataType": dt, "type": kind, "address": address, "channel": "1", "plc": "PLC1", "posDesignation": "PT", "name": "Pressure"}
	}
	rows := []record{r("AI", "%IW4", "PT", "INT"), r("DI", "E5.3", "DT", "BOOL"), r("DO", "A5.3", "OUT", "BOOL"), r("AI", "QW2", "SRC", "INT"), r("AI", "IW1024", "XL", "INT")}
	valid, issues := exchangePlan(rows, "PLC1", 1024)
	if len(valid) != 1 || len(issues) != 4 || valid[0].Address != "%Q5.3" {
		t.Fatal(valid, issues)
	}
	for _, format := range []string{"tia", "eplan"} {
		data, e := plcWorkbook(valid, format)
		if e != nil {
			t.Fatal(e)
		}
		z, e := zip.NewReader(bytes.NewReader(data), int64(len(data)))
		if e != nil {
			t.Fatal(e)
		}
		parts := map[string]string{}
		for _, f := range z.File {
			rc, _ := f.Open()
			b, _ := io.ReadAll(rc)
			rc.Close()
			parts[f.Name] = string(b)
		}
		wb := parts["xl/workbook.xml"]
		sheet := parts["xl/worksheets/sheet1.xml"]
		if !strings.Contains(sheet, "Q5.3") {
			t.Fatal(sheet)
		}
		if format == "tia" {
			if !strings.Contains(sheet, "%Q5.3") || !strings.Contains(wb, "TagTableProperties") || !strings.Contains(parts["docProps/custom.xml"], "TIA_Version") || !strings.Contains(parts["xl/worksheets/sheet2.xml"], "ASUOPT") {
				t.Fatal(wb)
			}
		} else if !strings.Contains(wb, "Assignment list") || strings.Contains(sheet, "%Q5.3") {
			t.Fatal(wb)
		}
	}
}

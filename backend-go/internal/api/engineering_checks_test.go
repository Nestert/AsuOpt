package api

import "testing"

func TestLineComparison(t *testing.T) {
	makeRow := func(tag string, ai int64) record {
		return record{"posDesignation": tag, "systemCode": "IN", "deviceType": "PT", "AI": ai, "id": int64(1)}
	}
	rows := []record{makeRow("IN-01-PT", 1), makeRow("IN-01-FT", 1), makeRow("IN-02-PT", 0), makeRow("IN-03-PT", 1), makeRow("IN-03-FT", 1), makeRow("FT-100", 1)}
	report, err := compareLines(rows, "IN", "IN-01")
	if err != nil || len(report["items"].([]record)) != 2 || report["unclassified"] != 1 {
		t.Fatalf("%v %v", report, err)
	}
	if _, err = compareLines(rows, "OTHER", "IN-01"); err == nil {
		t.Fatal("foreign line accepted")
	}
}

func TestReleaseImpact(t *testing.T) {
	makeData := func(value string, page int64) composition {
		return composition{
			Devices:   []record{{"id": int64(5), "posDesignation": "PT-1", "kip": record{"measuringLimits": value}}},
			Links:     []record{{"referenceId": int64(5), "versionId": int64(1), "page": int64(2)}},
			Documents: []record{{"documentId": int64(7), "name": "List", "versionId": page}},
		}
	}
	old := makeData("A", 1)
	if rows := impactRows(old, old); len(rows) != 0 {
		t.Fatal(rows)
	}
	if only := impactRows(old, makeData("A", 2)); len(only) != 1 || only[0]["field"] != "Версия документа" || only[0]["current"] != false {
		t.Fatalf("unreviewed sheet: %v", only)
	}
	rows := impactRows(old, makeData("B", 2))
	if len(rows) != 1 || rows[0]["before"] != "A" || rows[0]["after"] != "B" || rows[0]["current"] != false || rows[0]["page"] != int64(2) {
		t.Fatal(rows)
	}
}

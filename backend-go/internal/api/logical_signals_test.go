package api

import (
	"encoding/json"
	"net/http/httptest"
	"testing"
)

func TestLogicalSignalRegistry(t *testing.T) {
	db, call := signalWorkspaceFixture(t)
	call("POST", "1/signals", `{"name":"Данные","type":"NET"}`, 200)
	call("POST", "1/signals", `{"name":"Итог","type":"VAR"}`, 200)
	if _, err := db.Exec(`INSERT INTO assignments VALUES(1,10,3,2),(1,11,4,1)`); err != nil {
		t.Fatal(err)
	}
	for _, path := range []string{"1/signals", "1/devices?sort=NET", "1/devices?sort=VAR"} {
		var result struct{ Totals map[string]int }
		if err := json.Unmarshal(call("GET", path, "", 200), &result); err != nil {
			t.Fatal(err)
		}
		if result.Totals["AI"] != 4 || result.Totals["NET"] != 2 || result.Totals["VAR"] != 1 {
			t.Fatalf("%s: %+v", path, result)
		}
	}
}

func TestLogicalLoopsAndPLCExport(t *testing.T) {
	db, call := loopFixture(t)
	if _, err := db.Exec(`INSERT INTO signals VALUES(3,'Сеть','NET'),(4,'Итог','VAR');
 INSERT INTO project_signals(project_id,signal_id) VALUES(1,3),(1,4);
 INSERT INTO assignments VALUES(1,10,3,1),(1,11,4,2);`); err != nil {
		t.Fatal(err)
	}
	for kind, n := range map[string]float64{"NET": 1, "VAR": 2} {
		if got := call("1/loops?type="+kind, "", 200); got["total"] != n {
			t.Fatal(got)
		}
	}
	call("1/loops", `{"revision":1,"referenceId":10,"signalId":3,"ordinal":1,"values":{"nature":"physical","cabinet":"C","module":"A","channel":"1","plc":"PLC1","station":"S","slot":"0"}}`, 400)
	call("1/loops", `{"revision":1,"referenceId":11,"signalId":4,"ordinal":1,"values":{"nature":"network"}}`, 400)
	call("1/loops", `{"revision":1,"referenceId":10,"signalId":3,"ordinal":1,"values":{"nature":"network","plc":"PLC1"}}`, 200)
	call("1/loops", `{"revision":1,"referenceId":11,"signalId":4,"ordinal":1,"values":{"nature":"logical","plc":"CALC"}}`, 200)
	if _, err := db.Exec(`INSERT INTO signal_loops(project_id,reference_id,signal_id,ordinal,nature,plc,channel,variable,address,dataType)
 VALUES (1,10,1,1,'physical','PLC1','0','pressure','%IW4','INT')`); err != nil {
		t.Fatal(err)
	}
	list := call("1/exchange", "", 200)
	if list["unassigned"] != float64(3) || len(list["controllers"].([]any)) != 1 {
		t.Fatal(list)
	}
	result := call("1/exchange?plc=PLC1&family=1200", "", 200)
	if result["count"] != float64(1) || len(result["issues"].([]any)) != 0 {
		t.Fatal(result)
	}
	if _, err := db.Exec("UPDATE assignments SET quantity=50001 WHERE signal_id=3"); err != nil {
		t.Fatal(err)
	}
	call("1/exchange?plc=PLC1&family=1200", "", 200)
}

func TestP7QualityOnlyRequiresVariablesForPhysicalImports(t *testing.T) {
	db, _ := workbookFixture(t)
	tx, err := db.Begin()
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback()
	a := workspace{Tx: tx, project: 1, request: httptest.NewRequest("GET", "/", nil)}
	if _, err = tx.Exec(`INSERT INTO device_references(id,project_id,posDesignation,deviceType,createdAt,updatedAt) VALUES (1,1,'A','Type','','');
 INSERT INTO device_references(id,project_id,posDesignation,deviceType,createdAt,updatedAt) VALUES (2,1,'B','Type','','');
 INSERT INTO signals(project_id,id,name,type,createdAt,updatedAt) VALUES(1,1,'Speed','AI','',''),(1,2,'Network','NET','',''),(1,3,'Calc','VAR','',''),(1,4,'Manual','DI','','');
 INSERT INTO project_signals(project_id,signal_id) VALUES(1,1),(1,2),(1,3),(1,4);
 INSERT INTO workbook_signals VALUES(1,'["p7","G","AI","M","X"]',1),(1,'["p7","G","NET","","Y"]',2),(1,'["p7","G","VAR","","Z"]',3);
 INSERT INTO assignments VALUES(1,1,1,1),(1,1,2,1),(1,1,3,1),(1,1,4,2);
 INSERT INTO signal_loops(project_id,reference_id,signal_id,ordinal,nature,tag,variable)
 VALUES (1,1,1,1,'physical','A_Speed',''),(1,1,2,1,'network','Net',''),(1,1,3,1,'logical','','')`); err != nil {
		t.Fatal(err)
	}
	check := func(expected int) {
		t.Helper()
		snapshot, issues, err := a.inspect()
		if err != nil {
			t.Fatal(err)
		}
		if snapshot.Devices[0]["NET"] != int64(1) || snapshot.Devices[1]["NET"] != nil || snapshot.Devices[1]["VAR"] != nil {
			t.Fatal("zero counts would falsely change previously issued devices")
		}
		n := 0
		for _, i := range issues {
			if i["signalId"] == nil {
				continue
			}
			n++
			if i["severity"] != "error" || i["deviceId"] != int64(1) || i["ordinal"] == nil || (i["signalId"] != int64(1) && i["signalId"] != int64(3)) {
				t.Fatal(i)
			}
		}
		if n != expected {
			t.Fatal(issues)
		}
	}
	check(2)
	if _, err = tx.Exec(`UPDATE signal_loops SET variable='AI_A_Speed' WHERE signal_id=1;UPDATE signal_loops SET tag='Calc' WHERE signal_id=3`); err != nil {
		t.Fatal(err)
	}
	check(0)
	if _, err = tx.Exec("DELETE FROM signal_loops WHERE signal_id=1"); err != nil {
		t.Fatal(err)
	}
	check(1)
}

package main

import (
	"database/sql"
	"os"
	"strings"
	"testing"
)

func TestWorkbookMigration(t *testing.T) {
	upgrade, err := os.ReadFile("../../../scripts/012_workbooks.sql")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasSuffix(strings.TrimSpace(schema), strings.TrimSpace(string(upgrade))) {
		t.Fatal("fresh schema and migration differ")
	}
	db, err := sql.Open("sqlite3", ":memory:?_foreign_keys=on")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if _, err = db.Exec(schema); err != nil {
		t.Fatal(err)
	}
	if _, err = db.Exec("INSERT INTO workbook_refs(project_id,tag,reference_id) VALUES(1,'PT',1)"); err == nil {
		t.Fatal("foreign key not checked")
	}
}

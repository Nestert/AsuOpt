package main

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

func TestPreviewProfileIsExplicitAndPortable(t *testing.T) {
	root := t.TempDir()
	for _, path := range []string{"data", "web", "workers"} {
		if err := os.Mkdir(filepath.Join(root, path), 0700); err != nil {
			t.Fatal(err)
		}
	}
	for _, path := range []string{"data/database.sqlite", "web/index.html", "workers/render.py"} {
		if err := os.WriteFile(filepath.Join(root, filepath.FromSlash(path)), []byte("synthetic"), 0600); err != nil {
			t.Fatal(err)
		}
	}
	file := filepath.Join(root, "profile.json")
	valid := map[string]any{"schema": 1, "mode": "synthetic-home-preview", "database": "data/database.sqlite", "frontend": "web", "pdf_worker": "workers/render.py", "port": 3002, "connections": 4, "write_fixture": true}
	write := func(values map[string]any) {
		b, e := json.Marshal(values)
		if e != nil {
			t.Fatal(e)
		}
		if e = os.WriteFile(file, b, 0600); e != nil {
			t.Fatal(e)
		}
	}
	write(valid)
	profile, err := loadPreviewProfile(file)
	if err != nil {
		t.Fatal(err)
	}
	if profile.Port != 3002 || profile.Connections != 4 || !profile.WriteFixture {
		t.Fatalf("unexpected profile %+v", profile)
	}
	// EvalSymlinks may normalize drive-letter/short-name spelling on Windows.
	// Compare file identity and keep the resolver's containment checks intact.
	for _, item := range []struct{ actual, expected string }{
		{profile.Database, "data/database.sqlite"},
		{profile.Frontend, "web"},
		{profile.PDFWorker, "workers/render.py"},
	} {
		actual, e := os.Stat(item.actual)
		if e != nil {
			t.Fatal(e)
		}
		expected, e := os.Stat(filepath.Join(root, filepath.FromSlash(item.expected)))
		if e != nil {
			t.Fatal(e)
		}
		if !os.SameFile(actual, expected) {
			t.Fatalf("profile path does not identify expected fixture file: %s", item.expected)
		}
	}
	for _, change := range []map[string]any{
		{"mode": "other"}, {"schema": 2}, {"port": 0}, {"connections": 9},
		{"database": filepath.Join(root, "data", "database.sqlite")},
		{"frontend": "missing"}, {"pdf_worker": "web"}, {"secret": "not permitted"},
	} {
		bad := map[string]any{}
		for k, v := range valid {
			bad[k] = v
		}
		for k, v := range change {
			bad[k] = v
		}
		write(bad)
		if _, err = loadPreviewProfile(file); err == nil {
			t.Errorf("accepted invalid profile: %v", change)
		}
	}
	write(valid)
	b, err := os.ReadFile(file)
	if err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(file, append(b, []byte("{}")...), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err = loadPreviewProfile(file); err == nil {
		t.Fatal("accepted a second JSON object")
	}
}

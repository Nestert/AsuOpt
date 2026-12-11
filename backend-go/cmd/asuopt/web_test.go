package main

import (
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestWebHandlerServesOnlyBuildFiles(t *testing.T) {
	dir := t.TempDir()
	build := filepath.Join(dir, "build")
	data := filepath.Join(dir, "data")
	if err := os.MkdirAll(filepath.Join(build, "static", "js"), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(data, 0700); err != nil {
		t.Fatal(err)
	}
	for name, content := range map[string]string{
		filepath.Join(build, "index.html"):              "<html>synthetic frontend</html>",
		filepath.Join(build, "static", "js", "main.js"): "const fixture = 1;",
		filepath.Join(build, "manifest.json"):           "{}",
		filepath.Join(data, "database.sqlite"):          "synthetic db not public",
	} {
		if err := os.WriteFile(name, []byte(content), 0600); err != nil {
			t.Fatal(err)
		}
	}
	api := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusUnauthorized)
		_, _ = io.WriteString(w, "synthetic API")
	})
	handler, closeRoot, err := withFrontend(api, build, data)
	if err != nil {
		t.Fatal(err)
	}
	defer closeRoot()
	cases := []struct {
		method, path string
		status       int
		contains     string
	}{
		{"GET", "/", 200, "synthetic frontend"},
		{"GET", "/static/js/main.js", 200, "fixture"},
		{"GET", "/manifest.json", 200, "{}"},
		{"HEAD", "/", 200, ""},
		{"GET", "/api/documents", 401, "synthetic API"},
		{"GET", "/api", 401, "synthetic API"},
		{"GET", "/uploads/documents/example.pdf", 404, ""},
		{"GET", "/database.sqlite", 404, ""},
		{"GET", "/static/js/", 404, ""},
		{"GET", "/static/no-such.js", 404, ""},
		{"POST", "/", 405, ""},
	}
	for _, c := range cases {
		r := httptest.NewRequest(c.method, c.path, nil)
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, r)
		if w.Code != c.status || !strings.Contains(w.Body.String(), c.contains) {
			t.Errorf("%s %s: got %d %q", c.method, c.path, w.Code, w.Body.String())
		}
		if strings.Contains(w.Body.String(), "synthetic db not public") {
			t.Fatal("private fixture data was served")
		}
	}
	for _, root := range []string{dir, data, filepath.Join(dir, "missing")} {
		_, closeInvalid, err := withFrontend(api, root, data)
		if err == nil {
			closeInvalid()
			t.Errorf("invalid frontend root accepted: %s", root)
		}
	}
}

package main

import (
	"fmt"
	"io/fs"
	"net/http"
	"os"
	"path/filepath"
	"strings"
)

// withFrontend serves only an explicitly selected, separate React build.
// The existing API handler (including authentication and write checks) is unchanged.
func withFrontend(api http.Handler, buildDir, dataDir string) (http.Handler, func(), error) {
	buildDir, err := filepath.Abs(buildDir)
	if err != nil {
		return nil, nil, err
	}
	buildDir, err = filepath.EvalSymlinks(buildDir)
	if err != nil {
		return nil, nil, err
	}
	dataDir, err = filepath.Abs(dataDir)
	if err != nil {
		return nil, nil, err
	}
	dataDir, err = filepath.EvalSymlinks(dataDir)
	if err != nil {
		return nil, nil, err
	}
	inside := func(base, target string) bool {
		rel, err := filepath.Rel(base, target)
		return err == nil && rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator))
	}
	if inside(buildDir, dataDir) || inside(dataDir, buildDir) {
		return nil, nil, fmt.Errorf("frontend and database directories must be separate")
	}
	root, err := os.OpenRoot(buildDir)
	if err != nil {
		return nil, nil, err
	}
	index, err := fs.Stat(root.FS(), "index.html")
	if err != nil || !index.Mode().IsRegular() {
		_ = root.Close()
		return nil, nil, fmt.Errorf("frontend index.html must be a regular file")
	}
	closeRoot := func() { _ = root.Close() }
	handler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/api" || strings.HasPrefix(r.URL.Path, "/api/") {
			api.ServeHTTP(w, r)
			return
		}
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Cache-Control", "no-store")
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			w.Header().Set("Allow", "GET, HEAD")
			http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
			return
		}
		name := strings.TrimPrefix(r.URL.Path, "/")
		if name == "" {
			name = "index.html"
		}
		switch name {
		case "index.html", "asuopt.svg", "favicon.ico", "manifest.json", "asset-manifest.json", "logo192.png", "logo512.png", "robots.txt":
		default:
			if !strings.HasPrefix(name, "static/") {
				http.NotFound(w, r)
				return
			}
		}
		if !fs.ValidPath(name) || strings.Contains(name, "\\") {
			http.NotFound(w, r)
			return
		}
		f, err := root.Open(filepath.FromSlash(name))
		if err != nil {
			http.NotFound(w, r)
			return
		}
		defer f.Close()
		info, err := f.Stat()
		if err != nil || !info.Mode().IsRegular() {
			http.NotFound(w, r)
			return
		}
		http.ServeContent(w, r, filepath.Base(name), info.ModTime(), f)
	})
	return handler, closeRoot, nil
}

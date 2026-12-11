package main

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"github.com/mattn/go-sqlite3"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"time"

	"github.com/Nestert/AsuOpt/backend-go/internal/api"
)

// A packaged Windows launch uses the directory beside the executable.
// No database discovery, automatic migration, or shared JWT secret.
func startPilot(dir, web, worker string, port int, edit, desktop bool) error {
	if desktop {
		exe, e := os.Executable()
		if e != nil {
			return e
		}
		base := filepath.Dir(exe)
		dir = filepath.Join(base, "workspace")
		web = filepath.Join(base, "web")
		worker = filepath.Join(base, "workers", "render_pdf_page.py")
		if runtime.GOOS == "windows" {
			python := filepath.Join(base, "python")
			if e = os.Setenv("PATH", python+string(os.PathListSeparator)+os.Getenv("PATH")); e != nil {
				return e
			}
		}
	}
	dir, e := filepath.Abs(dir)
	if e != nil {
		return e
	}
	dir, e = filepath.EvalSymlinks(dir)
	if e != nil {
		return e
	}
	root := filepath.Join(dir, "server")
	var receipt struct {
		ID                 string
		Schema, Unresolved int
	}
	data, e := os.ReadFile(filepath.Join(dir, "pilot.json"))
	if e != nil || json.Unmarshal(data, &receipt) != nil || receipt.Schema != 11 || receipt.ID == "" {
		return errors.New("expected a verified pilot restore (pilot.json)")
	}
	for _, name := range []string{"database.sqlite", "uploads"} {
		f := filepath.Join(root, name)
		real, e := filepath.EvalSymlinks(f)
		if e != nil || real != f {
			return errors.New("expected a local database and uploads")
		}
	}
	p := filepath.ToSlash(filepath.Join(root, "database.sqlite"))
	if runtime.GOOS == "windows" {
		if len(filepath.VolumeName(p)) != 2 {
			return errors.New("local drive required")
		}
		p = "/" + p
	}
	mode := "mode=ro&_query_only=on"
	if edit {
		mode = "mode=rw&_txlock=immediate&_locking_mode=EXCLUSIVE"
	}
	uri := url.URL{Scheme: "file", Path: p, RawQuery: mode + "&_foreign_keys=on&_busy_timeout=1000"}
	sql.Register("asuopt", &sqlite3.SQLiteDriver{ConnectHook: func(c *sqlite3.SQLiteConn) error {
		return c.RegisterFunc("fold", strings.ToLower, true)
	}})
	db, e := sql.Open("asuopt", uri.String())
	if e != nil {
		return e
	}
	defer db.Close()
	db.SetMaxOpenConns(1)
	var unresolved int
	if e = db.QueryRow("SELECT unresolved FROM pilot_workspace WHERE id=? AND schema_version=11", receipt.ID).Scan(&unresolved); e != nil || unresolved != receipt.Unresolved {
		return errors.New("restore identity mismatch or database in use")
	}
	if edit {
		if unresolved != 0 {
			return errors.New("unresolved legacy links prevent editing")
		}
		if _, e = db.Exec("BEGIN EXCLUSIVE; COMMIT"); e != nil {
			return e
		}
	}
	var integrity string
	var violations int
	if db.QueryRow("PRAGMA integrity_check").Scan(&integrity) != nil || integrity != "ok" || db.QueryRow("SELECT count(*) FROM pragma_foreign_key_check").Scan(&violations) != nil || violations != 0 {
		return errors.New("SQLite integrity check failed")
	}
	if e = api.CheckFiles(db, root); e != nil {
		return e
	}
	if _, e = os.Stat(worker); e != nil {
		return errors.New("PDF worker missing")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	if e = exec.CommandContext(ctx, "python3", "-I", "-c", "import fitz").Run(); e != nil {
		return errors.New("Python 3 with PyMuPDF required")
	}
	secret := make([]byte, 48)
	if _, e = rand.Read(secret); e != nil {
		return e
	}
	jobs := api.NewComparisonJobs()
	defer jobs.Cancel()
	service := api.Server{DB: db, Secret: secret, FixtureRoot: root, PDFWorker: worker, ComparisonJobs: jobs, Pilot: true, Edit: edit, Unresolved: unresolved}
	handler := service.Handler()
	if web != "" {
		var closeWeb func()
		handler, closeWeb, e = withFrontend(handler, web, dir)
		if e != nil {
			return e
		}
		defer closeWeb()
	}
	listener, e := net.Listen("tcp", fmt.Sprintf("127.0.0.1:%d", port))
	if e != nil {
		return e
	}
	host := listener.Addr().String()
	local := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Host != host || (r.Header.Get("Origin") != "" && r.Header.Get("Origin") != "http://"+host) {
			http.Error(w, "Local access only", 403)
			return
		}
		handler.ServeHTTP(w, r)
	})
	if desktop && runtime.GOOS == "windows" {
		if e = exec.Command("rundll32", "url.dll,FileProtocolHandler", "http://"+host).Start(); e != nil {
			return e
		}
	}
	stopFile := ""
	if edit && runtime.GOOS == "windows" {
		stopFile = filepath.Join(dir, fmt.Sprintf("stop-%d", os.Getpid()))
	}
	return serveHTTP(&http.Server{Handler: local, ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 2 * time.Minute, WriteTimeout: 3 * time.Minute, IdleTimeout: 60 * time.Second, MaxHeaderBytes: 16 << 10}, listener, jobs, stopFile)
}

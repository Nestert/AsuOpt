// Standalone Go backend under phased migration. Synthetic benchmark and verified local restore modes.
package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"flag"
	"fmt"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"time"

	"github.com/Nestert/AsuOpt/backend-go/internal/api"
	_ "github.com/mattn/go-sqlite3"
)

func main() {
	file := flag.String("db", "", "synthetic fixture database")
	connections := flag.Int("connections", 4, "read connections 1..8")
	writeFixture := flag.Bool("write-fixture", false, "allow writes only to marked synthetic fixture")
	pdfWorker := flag.String("pdf-worker", "", "explicit path to existing Python PDF renderer")
	webRoot := flag.String("web-root", "", "explicit separate React build directory")
	port := flag.Int("port", 0, "loopback port (0 chooses an available port)")
	recoverFixture := flag.Bool("recover-fixture-comparisons", false, "recover interrupted comparisons on a stopped synthetic copy, without starting HTTP")
	profile := flag.String("profile", "", "explicit synthetic preview profile JSON")
	restored := flag.String("restored", "", "verified pilot directory")
	edit := flag.Bool("edit", false, "enable editing a verified pilot")
	initialize := flag.String("init", "", "create a new Go workspace, reading the administrator password on stdin")
	first := flag.String("first-admin", "", "create the first admin in a stopped, migrated workspace without an administrator")
	admin := flag.String("admin", "", "new administrator username")
	email := flag.String("email", "", "new administrator email")
	flag.Parse()
	if *initialize != "" || *first != "" || *admin != "" || *email != "" {
		if *first != "" {
			*initialize = *first
		}
		if flag.NFlag() != 3 || flag.NArg() != 0 || *initialize == "" || *admin == "" || *email == "" {
			log.Fatal("use --init PATH --admin NAME --email ADDRESS")
		}
		if err := initWorkspace(*initialize, *admin, *email, os.Stdin, *first != ""); err != nil {
			log.Fatal(err)
		}
		return
	}
	if *restored != "" || len(os.Args) == 1 || *edit {
		if *file != "" || *profile != "" || *recoverFixture || *writeFixture || flag.NArg() != 0 {
			log.Fatal("incompatible pilot flags")
		}
		if e := startPilot(*restored, *webRoot, *pdfWorker, *port, *edit, *restored == ""); e != nil {
			log.Fatal(e)
		}
		return
	}
	if *profile != "" {
		count := 0
		flag.Visit(func(f *flag.Flag) { count++ })
		if count != 1 || flag.NArg() != 0 {
			log.Fatal("profile cannot be combined with other options")
		}
		c, err := loadPreviewProfile(*profile)
		if err != nil {
			log.Fatal(err)
		}
		*file = c.Database
		*webRoot = c.Frontend
		*pdfWorker = c.PDFWorker
		*port = c.Port
		*connections = c.Connections
		*writeFixture = c.WriteFixture
	}
	if *recoverFixture && (!*writeFixture || *webRoot != "" || *port != 0 || *pdfWorker == "") {
		log.Fatal("offline fixture recovery requires --write-fixture, --pdf-worker and no web listener")
	}
	if *file == "" || *connections < 1 || *connections > 8 || *port < 0 || *port > 65535 {
		log.Fatal("specify --db and connections 1..8")
	}
	p, e := filepath.Abs(*file)
	if e != nil {
		log.Fatal(e)
	}
	marker, e := os.ReadFile(filepath.Join(filepath.Dir(p), ".asuopt-synthetic-fixture"))
	if e != nil || string(marker) != "AsuOpt synthetic Go benchmark\n" || filepath.Base(p) != "database.sqlite" {
		log.Fatal("migration backend refuses non-synthetic DB")
	}
	secret := os.Getenv("ASUOPT_GO_JWT_SECRET")
	if len(secret) < 32 {
		log.Fatal("explicit synthetic JWT secret required")
	}
	query := "mode=ro&_query_only=on&_busy_timeout=5000"
	if *writeFixture {
		query = "mode=rw&_foreign_keys=on&_busy_timeout=5000&_txlock=immediate"
		*connections = 1
	}
	// SQLite file URIs require forward slashes and a leading slash before a Windows drive.
	uriPath := filepath.ToSlash(p)
	if volume := filepath.VolumeName(p); volume != "" {
		if len(volume) != 2 || volume[1] != ':' {
			log.Fatal("only local fixture paths supported")
		}
		uriPath = "/" + uriPath
	}
	uri := url.URL{Scheme: "file", Path: uriPath, RawQuery: query}
	db, e := sql.Open("sqlite3", uri.String())
	if e != nil {
		log.Fatal(e)
	}
	defer db.Close()
	db.SetMaxOpenConns(*connections)
	db.SetMaxIdleConns(*connections)
	if e = db.Ping(); e != nil {
		log.Fatal(e)
	}
	service := api.Server{DB: db, Secret: []byte(secret), WriteFixture: *writeFixture, FixtureRoot: filepath.Dir(p), PDFWorker: *pdfWorker}
	if *recoverFixture {
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Minute)
		defer cancel()
		summary, err := service.RecoverFixtureComparisons(ctx)
		raw, _ := json.Marshal(summary)
		fmt.Println("RECOVERY_RESULT " + string(raw))
		if err != nil {
			log.Fatal(err)
		}
		if summary.Failed > 0 || len(summary.Unresolved) > 0 {
			log.Fatal("fixture recovery contains failed or unresolved comparisons")
		}
		return
	}
	jobs := api.NewComparisonJobs()
	defer jobs.Cancel()
	service.ComparisonJobs = jobs
	handler := service.Handler()
	if *webRoot != "" {
		var closeRoot func()
		handler, closeRoot, e = withFrontend(handler, *webRoot, filepath.Dir(p))
		if e != nil {
			log.Fatal(e)
		}
		defer closeRoot()
	}
	listener, e := net.Listen("tcp", fmt.Sprintf("127.0.0.1:%d", *port))
	if e != nil {
		log.Fatal(e)
	}
	server := http.Server{Handler: handler, ReadHeaderTimeout: 5 * time.Second, WriteTimeout: 30 * time.Second, IdleTimeout: 60 * time.Second, MaxHeaderBytes: 16 << 10}
	if e = serveHTTP(&server, listener, jobs, ""); e != nil {
		log.Fatal(e)
	}
}

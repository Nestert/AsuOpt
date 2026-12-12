package main

import (
	"crypto/rand"
	"database/sql"
	_ "embed"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"net/mail"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"unicode/utf8"

	"golang.org/x/crypto/bcrypt"
)

//go:embed schema.sql
var schema string

// Create the receipt last. A partial init cannot be opened or silently reused.
func initWorkspace(dir, user, email string, input io.Reader, existing bool) error {
	address, err := mail.ParseAddress(email)
	if err != nil || address.Address != email || utf8.RuneCountInString(email) > 100 ||
		strings.TrimSpace(user) != user || utf8.RuneCountInString(user) < 3 || utf8.RuneCountInString(user) > 50 {
		return errors.New("invalid administrator name or email")
	}
	raw, err := io.ReadAll(io.LimitReader(input, 75))
	if err != nil {
		return err
	}
	password := strings.TrimSuffix(strings.TrimSuffix(string(raw), "\n"), "\r")
	if len(password) < 12 || len(password) > 72 || strings.ContainsAny(password, "\r\n") || !utf8.ValidString(password) {
		return errors.New("supply one password of 12–72 UTF-8 bytes on stdin")
	}
	hash, err := bcrypt.GenerateFromPassword([]byte(password), 12)
	if err != nil {
		return err
	}
	if existing {
		return firstAdmin(dir, user, email, string(hash))
	}
	id := make([]byte, 16)
	if _, err = rand.Read(id); err != nil {
		return err
	}
	key := hex.EncodeToString(id)
	if err = os.Mkdir(dir, 0700); err != nil {
		return err
	}
	root := filepath.Join(dir, "server")
	if err = os.MkdirAll(filepath.Join(root, "uploads", "documents"), 0700); err != nil {
		return err
	}
	path, err := filepath.Abs(filepath.Join(root, "database.sqlite"))
	if err != nil {
		return err
	}
	db, err := sql.Open("sqlite3", path)
	if err != nil {
		return err
	}
	defer db.Close()
	db.SetMaxOpenConns(1)
	if _, err = db.Exec("PRAGMA foreign_keys=ON"); err != nil {
		return err
	}
	tx, err := db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err = tx.Exec(schema); err != nil {
		return err
	}
	if _, err = tx.Exec("INSERT INTO users(username,email,password,role,is_active,created_at,updated_at) VALUES(?,?,?,'admin',1,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)", user, email, string(hash)); err != nil {
		return err
	}
	if _, err = tx.Exec("INSERT INTO pilot_workspace VALUES(?,12,0)", key); err != nil {
		return err
	}
	if err = tx.Commit(); err != nil {
		return err
	}
	receipt, err := json.Marshal(map[string]any{"id": key, "schema": 12, "unresolved": 0})
	if err != nil {
		return err
	}
	return os.WriteFile(filepath.Join(dir, "pilot.json"), receipt, 0600)
}

// Explicit offline provisioning only. Never promote a registered user or
// overwrite an existing administrator, including a disabled account.
func firstAdmin(dir, user, email, hash string) error {
	var receipt struct {
		ID                 string
		Schema, Unresolved int
	}
	data, err := os.ReadFile(filepath.Join(dir, "pilot.json"))
	if err != nil || json.Unmarshal(data, &receipt) != nil || receipt.ID == "" || receipt.Schema != 12 || receipt.Unresolved != 0 {
		return errors.New("expected a verified schema 012 workspace")
	}
	path, err := filepath.Abs(filepath.Join(dir, "server", "database.sqlite"))
	if err != nil {
		return err
	}
	path = filepath.ToSlash(path)
	if runtime.GOOS == "windows" {
		if len(filepath.VolumeName(path)) != 2 {
			return errors.New("local drive required")
		}
		path = "/" + path
	}
	uri := url.URL{Scheme: "file", Path: path, RawQuery: "mode=rw&_txlock=exclusive&_foreign_keys=on&_busy_timeout=1000"}
	db, err := sql.Open("sqlite3", uri.String())
	if err != nil {
		return err
	}
	defer db.Close()
	tx, err := db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	result, err := tx.Exec(`INSERT INTO users(username,email,password,role,is_active,created_at,updated_at)
  SELECT ?,?,?,'admin',1,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP
  WHERE EXISTS (SELECT 1 FROM pilot_workspace WHERE id=? AND schema_version=12 AND unresolved=0)
    AND NOT EXISTS (SELECT 1 FROM users WHERE role='admin')`, user, email, hash, receipt.ID)
	if err != nil {
		return err
	}
	if count, e := result.RowsAffected(); e != nil || count != 1 {
		return errors.New("admin already exists or workspace identity mismatch")
	}
	return tx.Commit()
}

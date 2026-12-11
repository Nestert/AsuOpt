package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
)

// Synthetic preview profiles are deliberately not a production-data mode.
// Secrets stay in the process environment, never in this file.
type previewProfile struct {
	Schema       int    "json:\"schema\""
	Mode         string "json:\"mode\""
	Database     string "json:\"database\""
	Frontend     string "json:\"frontend\""
	PDFWorker    string "json:\"pdf_worker\""
	Port         int    "json:\"port\""
	Connections  int    "json:\"connections\""
	WriteFixture bool   "json:\"write_fixture\""
}

func loadPreviewProfile(name string) (previewProfile, error) {
	var c previewProfile
	f, err := os.Open(name)
	if err != nil {
		return c, err
	}
	defer f.Close()
	data, err := io.ReadAll(io.LimitReader(f, 16385))
	if err != nil {
		return c, err
	}
	if len(data) > 16384 {
		return c, fmt.Errorf("profile exceeds 16 KiB")
	}
	d := json.NewDecoder(bytes.NewReader(data))
	d.DisallowUnknownFields()
	if err = d.Decode(&c); err != nil {
		return c, err
	}
	if err = d.Decode(new(any)); err != io.EOF {
		return c, fmt.Errorf("profile must contain one JSON object")
	}
	if c.Schema != 1 || c.Mode != "synthetic-home-preview" || c.Port < 1 || c.Port > 65535 || c.Connections < 1 || c.Connections > 8 {
		return c, fmt.Errorf("invalid synthetic preview profile")
	}
	base, err := filepath.Abs(filepath.Dir(name))
	if err != nil {
		return c, err
	}
	base, err = filepath.EvalSymlinks(base)
	if err != nil {
		return c, err
	}
	resolve := func(value string, directory bool) (string, error) {
		if !filepath.IsLocal(value) {
			return "", fmt.Errorf("profile paths must be local relative paths")
		}
		target, err := filepath.EvalSymlinks(filepath.Join(base, value))
		if err != nil {
			return "", err
		}
		relative, err := filepath.Rel(base, target)
		if err != nil || relative == ".." || strings.HasPrefix(relative, ".."+string(filepath.Separator)) {
			return "", fmt.Errorf("profile path outside profile directory")
		}
		info, err := os.Stat(target)
		if err != nil {
			return "", err
		}
		if directory && !info.IsDir() || !directory && !info.Mode().IsRegular() {
			return "", fmt.Errorf("invalid profile path type")
		}
		return target, nil
	}
	c.Database, err = resolve(c.Database, false)
	if err != nil {
		return c, err
	}
	c.Frontend, err = resolve(c.Frontend, true)
	if err != nil {
		return c, err
	}
	c.PDFWorker, err = resolve(c.PDFWorker, false)
	if err != nil {
		return c, err
	}
	return c, nil
}

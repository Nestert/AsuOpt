package api

import (
	"context"
	"database/sql"
	"errors"
	"net/http"
	"regexp"
	"strings"
	"time"

	"github.com/Nestert/AsuOpt/backend-go/internal/auth"
)

const pdfTagMaxPages = 2000

var pdfTagToken = regexp.MustCompile("[\\pL\\pN]+(?:[-._/][\\pL\\pN]+)*")

type pdfTagResult struct {
	Pages           []int `json:"pages"`
	UnreadablePages []int `json:"unreadablePages"`
}

func pdfTagPages(pdf extractedPDF, tag string) (pdfTagResult, bool) {
	out := pdfTagResult{Pages: []int{}, UnreadablePages: []int{}}
	if pdf.PageCount < 1 || pdf.PageCount > pdfTagMaxPages || len(pdf.Pages) != pdf.PageCount {
		return out, false
	}
	for i, p := range pdf.Pages {
		if p.Page != i+1 {
			return out, false
		}
		if strings.TrimSpace(p.Text) == "" {
			out.UnreadablePages = append(out.UnreadablePages, p.Page)
			continue
		}
		// Some embedded fonts expose a printed hyphen as U+00AD. Do not
		// join across whitespace or conflate confusable Cyrillic and Latin tags.
		text := strings.ReplaceAll(p.Text, "\u00ad", "-")
		for _, token := range pdfTagToken.FindAllString(text, -1) {
			if strings.EqualFold(tag, token) {
				out.Pages = append(out.Pages, p.Page)
				break
			}
		}
	}
	return out, true
}

func (s Server) pdfTagSearch(slots chan struct{}) func(http.ResponseWriter, *http.Request, auth.User) {
	return func(w http.ResponseWriter, r *http.Request, _ auth.User) {
		tag := strings.TrimSpace(r.URL.Query().Get("q"))
		if tag == "" || len(tag) > 120 || pdfTagToken.FindString(tag) != tag {
			writeError(w, bad("INVALID_PDF_TAG", "Введите одно обозначение без пробелов (до 120 байт)."))
			return
		}
		id, e := routeID(r, "id")
		if e != nil {
			writeError(w, missing("Версия PDF не найдена"))
			return
		}
		vid, e := routeID(r, "versionId")
		if e != nil {
			writeError(w, missing("Версия PDF не найдена"))
			return
		}
		var v version
		e = v.scan(s.DB.QueryRowContext(r.Context(), "SELECT "+versionColumns+" FROM document_versions WHERE document_id=? AND id=?", id, vid))
		if errors.Is(e, sql.ErrNoRows) {
			writeError(w, missing("Версия PDF не найдена"))
			return
		}
		if e != nil {
			writeError(w, internal())
			return
		}
		if !strings.HasSuffix(strings.ToLower(v.filename), ".pdf") {
			writeError(w, bad("NOT_PDF", "Документ не является PDF"))
			return
		}
		select {
		case slots <- struct{}{}:
			defer func() { <-slots }()
		default:
			writeError(w, &requestError{429, "PDF_SEARCH_BUSY", "Поиск занят. Повтори запрос чуть позже."})
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), 12*time.Second)
		defer cancel()
		pdf, e := s.extractVersion(ctx, v)
		if result, ok := pdfTagPages(pdf, tag); e == nil && ok {
			w.Header().Set("Cache-Control", "no-store")
			writeJSON(w, 200, result)
		} else {
			writeError(w, &requestError{422, "PDF_SEARCH_UNAVAILABLE", "Не удалось проверить текстовый слой PDF. Попробуй снова или проверь видимость текста."})
		}
	}
}

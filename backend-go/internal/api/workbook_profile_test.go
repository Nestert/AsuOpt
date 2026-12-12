package api

import (
	"github.com/Nestert/AsuOpt/backend-go/internal/engineering"
	"testing"
)

func TestProfileColumns(t *testing.T) {
	s := &engineering.Sheet{Name: "Перечень КИП", Rows: map[int][]string{
		1: {"", "", "", "", "", "", "", "Данные для ОЛ"},
		2: {"Отделение", "ОЛ", "Код отделения", "Код оборудования", "Код КИП", "Тэг", "Тип прибора", "Диапазон измерений", "Единица измерения", "", "", "", "", "", "", "Описание", "", "", "Единица измерения"},
		3: {"1", "2", "3", "4", "5", "1"},
		4: {"Узел", "", "02", "02-A", "", "02-A-FE01\n02-A-FIT01", "Расходомер", "0-10", "л/с", "", "", "", "", "", "", "Вода", "", "", "м³/ч"},
	}}
	book := &engineering.Book{Sheets: []*engineering.Sheet{s}}
	opts := bookOptions{}
	info, err := describeBook(book, opts)
	if err != nil || info.Kind != "list-kip" || info.Header != 2 || info.Mapping["measureUnit"] != 19 {
		t.Fatalf("%+v %v", info, err)
	}
	src, err := readRegister(s, info, opts)
	if err != nil || len(src.Items) != 1 || src.Items[0].Tag != "02-A-FIT01" || src.Items[0].Aliases[0] != "02-A-FE01" || src.Items[0].Values["measureUnit"] != "м³/ч" || src.Items[0].Values["systemCode"] != "02" {
		t.Fatalf("%+v %v", src, err)
	}
	opts.Primary = map[int]string{4: "02-A-FE01"}
	src, err = readRegister(s, info, opts)
	if err != nil || src.Items[0].Tag != "02-A-FE01" {
		t.Fatal(src, err)
	}
}
func TestUniversalColumns(t *testing.T) {
	s := &engineering.Sheet{Name: "Данные", Rows: map[int][]string{5: {"Поз.", "Тип арматуры", "Кол-во ответных фитингов"}, 6: {"V1", "Кран", "-"}, 7: {"V2", "Задвижка", "1.5"}}}
	opts := bookOptions{Kind: "zra", Header: 5, Mapping: map[string]int{"posDesignation": 1, "valveType": 2}}
	info, err := describeBook(&engineering.Book{Sheets: []*engineering.Sheet{s}}, opts)
	if err != nil {
		t.Fatal(err)
	}
	src, err := readRegister(s, info, opts)
	if err != nil || len(src.Items) != 2 || src.Items[0].Values["fittingsCount"] != "" || src.Items[0].Values["valveType"] != "Кран" {
		t.Fatal(src, err)
	}
	for _, p := range src.Problems {
		if p.Level == "error" && p.Row == 7 {
			return
		}
	}
	t.Fatal("fractional fittings allowed")
}

func TestUniversalAutoChoosesDataOverCover(t *testing.T) {
	s := &engineering.Sheet{Name: "Входы", Rows: map[int][]string{5: {"Категория", "Вид сигнала", "Описание сигнала"}, 6: {"М", "AI", "Ток"}}}
	info, err := describeBook(&engineering.Book{Sheets: []*engineering.Sheet{{Name: "Введение", Rows: map[int][]string{1: {"Пример"}}}, s}}, bookOptions{})
	if err != nil || info.Kind != "signals" || info.Sheet != s.Name || info.Header != 5 {
		t.Fatalf("failed discovery %s %s %d %v", info.Kind, info.Sheet, info.Header, err)
	}
}
func TestListWithoutNumberingPreservesFirstDevice(t *testing.T) {
	s := &engineering.Sheet{Name: "Перечень ЗРА", Rows: map[int][]string{2: {"Отделение", "ОЛ", "Код отделения", "Код оборудования", "Код ЗРА", "Тэг", "Конструктивное исполнение"}, 3: {"Узел", "", "01", "01-A", "V1", "01-A-V1", "Кран"}}}
	info, err := describeBook(&engineering.Book{Sheets: []*engineering.Sheet{s}}, bookOptions{})
	if err != nil {
		t.Fatal(err)
	}
	src, err := readRegister(s, info, bookOptions{})
	if err != nil || len(src.Items) != 1 {
		t.Fatal("first device incorrectly skipped", err)
	}
}

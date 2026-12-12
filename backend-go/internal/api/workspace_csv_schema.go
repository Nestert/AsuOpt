package api

import (
	"bytes"
	"encoding/csv"
	"strings"
)

// Keep the existing KIP and ZRA column lists shared with the legacy importer.
// The workspace adds matching, validation and presentation to those definitions.
type csvField struct {
	importDeviceField
	required                  bool
	aliases, values           []string
	format, example, fallback string
}

var csvExamples = map[string]string{
	"posDesignation": "PT-101", "deviceType": "Датчик давления", "description": "Давление на выходе насоса",
	"systemCode": "W01", "parentSystem": "Водоснабжение", "plcType": "ПЛК", "unitArea": "Насосная",
	"section": "Секция 1", "manufacturer": "Завод приборов", "article": "PT-16", "measureUnit": "бар",
	"scale": "0–16", "note": "Уточнить по месту", "docLink": "Паспорт PT-101.pdf", "responsibilityZone": "КИП",
	"connectionScheme": "Давление", "power": "24 В DC", "plc": "PLC-01", "exVersion": "Общепромышленное",
	"environmentCharacteristics": "Вода, 20 °C", "signalPurpose": "Предупредительный", "controlPoints": "1",
	"completeness": "С монтажным комплектом", "measuringLimits": "0–16 бар, норма 6 бар",
	"designType": "Шаровый кран", "valveType": "Запорная", "actuatorType": "Пневматический", "pipePosition": "W-01",
	"nominalDiameter": "50", "pressureRating": "16", "pipeMaterial": "Сталь", "medium": "Вода",
	"positionSensor": "Концевой выключатель", "solenoidType": "3/2", "emergencyPosition": "НЗ",
	"controlPanel": "ШПУ-01", "airConsumption": "1,5", "connectionSize": "G1/4", "fittingsCount": "2",
	"tubeDiameter": "8", "limitSwitchType": "Индуктивный", "positionerType": "Без позиционера",
	"deviceDescription": "Кран на подаче воды", "category": "Давление", "operation": "Открыть",
	"signalType": "AI", "connectionType": "4–20 мА", "voltage": "24 В DC",
}

var csvSignalTypes = []string{"AI", "AO", "DI", "DO"}

func csvFields(kind string) []csvField {
	var columns []importDeviceField
	switch kind {
	case "signals":
		columns = []importDeviceField{
			{"category", "Категория", true}, {"signalType", "Вид сигнала", true}, {"description", "Описание сигнала", true},
			{"connectionType", "Тип подключения", true}, {"voltage", "Напряжение", true},
		}
	case "kip", "zra":
		columns = []importDeviceField{
			{"posDesignation", "Позиционное обозначение ОТХ", true}, {"deviceType", "Тип прибора", true},
			{"description", "Описание", true}, {"systemCode", "Код системы", true},
			{"parentSystem", "Родительская система", true}, {"plcType", "Тип ПЛК", true},
		}
		if kind == "zra" {
			columns[0].header = "Позиция запорной арматуры"
			columns[1].header = "Тип устройства"
			columns[2].header = "Описание (ТЕМП)"
			columns = append(columns, zraCSVFields...)
		} else {
			columns = append(columns, kipCSVFields...)
		}
	default:
		return nil
	}
	fields := make([]csvField, 0, len(columns))
	for _, col := range columns {
		f := csvField{importDeviceField: col, aliases: []string{col.header, col.key}, values: []string{}, format: "Текст", example: csvExamples[col.key]}
		switch col.key {
		case "posDesignation":
			f.required = true
			f.aliases = append(f.aliases, "Позиционное обозначение ОАС\n (ТЕМП)", "Обозначение", "Позиция", "Тэг", "Тег")
			if kind == "zra" {
				f.example = "XV-101"
			}
		case "deviceType":
			if kind == "kip" {
				f.required = true
				f.aliases = append(f.aliases, "Тип устройства")
			} else {
				f.fallback = "Запорная арматура"
				f.example = "Кран"
			}
		case "controlPoints", "fittingsCount":
			f.format = "Целое число от 0 до 2147483647"
		case "valveType":
			f.fallback = "Неизвестный"
		case "category", "description":
			if kind == "signals" {
				f.required = true
				f.format = "Вместе «Категория - Описание сигнала» до 255 символов"
			} else if kind == "zra" {
				if col.key == "category" {
					f.example = "Двухпозиционная арматура"
				} else {
					f.example = "Подача воды"
				}
			}
		case "signalType":
			f.required = true
			f.values = csvSignalTypes
			f.format = strings.Join(f.values, ", ") + " без учёта регистра"
		case "connectionType", "voltage":
			f.format = "Текст до 255 символов"
		}
		fields = append(fields, f)
	}
	return fields
}

func csvFieldInfo(kind string) []record {
	var result []record
	for _, f := range csvFields(kind) {
		result = append(result, record{"key": f.key, "label": f.header, "required": f.required,
			"aliases": f.aliases, "format": f.format, "example": f.example, "default": f.fallback, "values": f.values})
	}
	return result
}

func (a *workspace) importSchema() (any, error) {
	if a.user.Role != "admin" {
		return nil, forbidden()
	}
	kind := a.request.URL.Query().Get("kind")
	fields := csvFieldInfo(kind)
	if len(fields) == 0 {
		return nil, invalid()
	}
	duplicates := "Повторы по позиции в файле и проекте пропускаются. Существующие записи не меняются."
	if kind == "signals" {
		duplicates = "Название формируется как «Категория - Описание сигнала» (до 255 символов). Повторы по названию без учёта регистра и виду сигнала пропускаются."
	}
	return record{"kind": kind, "fields": fields, "duplicates": duplicates,
		"format": "CSV в UTF-8 до 10 МБ. Разделитель — точка с запятой или запятая. В первой строке до 256 разных непустых заголовков. Ниже добавьте хотя бы одну строку данных."}, nil
}

func (a *workspace) importTemplate() (any, error) {
	if a.user.Role != "admin" {
		return nil, forbidden()
	}
	q := a.request.URL.Query()
	kind, variant := q.Get("kind"), q.Get("variant")
	fields := csvFields(kind)
	if len(fields) == 0 || (variant != "minimal" && variant != "full") {
		return nil, invalid()
	}
	var headers []string
	for _, field := range fields {
		if variant == "full" || field.required {
			headers = append(headers, field.header)
		}
	}
	var b bytes.Buffer
	b.WriteString("\ufeff")
	writer := csv.NewWriter(&b)
	writer.Comma = ';'
	writer.UseCRLF = true
	if e := writer.Write(headers); e != nil {
		return nil, e
	}
	writer.Flush()
	if e := writer.Error(); e != nil {
		return nil, e
	}
	return download{kind + "-" + variant + ".csv", "text/csv; charset=utf-8", b.Bytes()}, nil
}

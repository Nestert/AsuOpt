// Package engineering reads and reconciles project workbooks without executing Excel.
package engineering

type Sheet struct {
	Name     string
	Rows     map[int][]string
	Hidden   int
	Formulas map[string]bool
	Missing  []string
}
type Book struct{ Sheets []*Sheet }

type Problem struct {
	Level   string `json:"level"` // error, warning, info
	Sheet   string `json:"sheet"`
	Row     int    `json:"row"`
	Code    string `json:"code"`
	Message string `json:"message"`
}
type P7 struct {
	Equipment   []Equipment
	Definitions []Definition
	Signals     []Signal
	Problems    []Problem
	Reserve     int // workbook percentage, 20 for 20%
}
type Equipment struct {
	Row                                                            int
	Department, Position, Code                                     string
	Tag, Name, Area, Parent, Category, Group, Cabinet, MCC, Status string
}
type Definition struct {
	Row                                                                            int
	Group, Name, Type, Component, Suffix, Template, Unit, Basis, Description, Note string
}
type Signal struct {
	Row, DefinitionRow, EquipmentRow                                                                              int
	Owner, Component, Electrical, Variable, Cabinet, Type, Group, Name, Interface, Unit, Basis, Description, Note string
}
type Cabinet struct {
	Name     string `json:"name"`
	IO       [4]int `json:"io"` // DI DO AI AO
	Reserved [4]int `json:"reserved"`
	Modules  [4]int `json:"modules"`
	Typical  int    `json:"typical"`
}

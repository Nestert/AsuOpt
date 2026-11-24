import type ExcelJS from 'exceljs';

export function addEngineeringWorksheet(book: ExcelJS.Workbook, title: string, columns: Array<[string, number]>, rows: ExcelJS.CellValue[][]) {
  const result = book.addWorksheet(title, { views: [{ state: 'frozen', ySplit: 1 }] });
  result.columns = columns.map(([header, width]) => ({ header, width }));
  result.addRows(rows);
  result.eachRow((row, index) => {
    row.font = { name: 'Arial', size: 10, bold: index === 1 };
    row.alignment = { vertical: 'top', wrapText: true };
    if (index === 1) row.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE7EEF8' } };
    row.eachCell(cell => { if (typeof cell.value === 'string') cell.numFmt = '@'; });
  });
  result.autoFilter = { from: 'A1', to: { row: result.rowCount, column: columns.length } };
  result.pageSetup = { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, printTitlesRow: '1:1' };
}

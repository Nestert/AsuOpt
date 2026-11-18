import ExcelJS from 'exceljs';
import type { EstimateKind, EstimatePrice, ProjectEstimateDto } from '../contracts/projectEstimate';
import { bomKindLabels, bomUnitLabels, type BomFilter, type BomSnapshot } from '../contracts/bom';

function page(book: ExcelJS.Workbook, name: string, columns: [string, number][], rows: ExcelJS.CellValue[][]) {
  const sheet = book.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1, showGridLines: false }] });
  sheet.columns = columns.map(([header, width]) => ({ header, width }));
  const header = sheet.getRow(1);
  header.font = { name: 'Arial', bold: true, color: { argb: 'FF193052' } };
  header.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE7EEF8' } };
  header.alignment = { vertical: 'middle', wrapText: true };
  header.height = 32;
  for (const values of rows) {
    const row = sheet.addRow(values);
    row.font = { name: 'Arial', size: 10, color: { argb: 'FF263752' } };
    row.alignment = { vertical: 'top', wrapText: true };
    row.height = Math.min(300, Math.max(22, ...values.map((value, i) => typeof value === 'string' ?
      15 * value.split('\n').reduce((count, text) => count + Math.max(1, Math.ceil(text.length / (columns[i][1] - 2))), 0) : 22)));
    row.eachCell(cell => { if (typeof cell.value === 'string') cell.numFmt = '@'; });
  }
  sheet.autoFilter = { from: 'A1', to: { row: Math.max(1, sheet.rowCount), column: columns.length } };
  sheet.pageSetup = { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, printTitlesRow: '1:1' };
}

export async function projectBomWorkbook(snapshot: BomSnapshot, filter: BomFilter) {
  const book = new ExcelJS.Workbook(), stamp = new Date();
  book.creator = 'АСУ-Оптимизация'; book.created = stamp;
  page(book, 'Спецификация', [
    ['Ключ строки', 33], ['Вид', 17], ['Наименование', 28], ['Производитель', 24], ['Артикул', 20], ['Модель', 22],
    ['Исполнение', 42], ['Ед.', 9], ['Количество', 16], ['Известное количество', 18], ['Позиций без количества', 17], ['Изделие идентифицировано', 22],
  ], snapshot.items.map(item => [item.key, bomKindLabels[item.kind], item.name, item.manufacturer, item.article, item.model,
    item.execution, bomUnitLabels[item.unit], item.quantity, item.knownQuantity, item.incompleteSources, item.identified ? 'Да' : 'Нет']));
  page(book, 'Исходные позиции', [
    ['Ключ строки', 33], ['Вид', 17], ['ID позиции', 37], ['Обозначение', 36], ['Количество', 17], ['Ед.', 9], ['Основание количества', 46],
  ], snapshot.items.flatMap(item => item.sources.map(source => [item.key, bomKindLabels[item.kind], source.id, source.designation, source.quantity, bomUnitLabels[item.unit], source.quantityBasis])));
  page(book, 'Предпосылки', [['Поле', 28], ['Значение', 90]], [
    ['Проект', snapshot.project.name], ['Код проекта', snapshot.project.code], ['Сформировано (UTC)', stamp.toISOString()],
    ['Поиск', filter.q], ['Вид', filter.kind ? bomKindLabels[filter.kind] : 'Все виды'],
    ...snapshot.assumptions.map((assumption, index) => [`Правило ${index + 1}`, assumption]),
  ]);
  return Buffer.from(await book.xlsx.writeBuffer());
}

const kinds: Record<EstimateKind, string> = {
  materials: 'Материалы', reserve: 'Запас', extra: 'Доп. материалы', assembly: 'Сборка',
  engineering: 'Проектирование', commissioning: 'Пусконаладка',
};
const vat: Record<EstimatePrice['vat'], string> = { included: 'С НДС', excluded: 'Без НДС', unknown: 'Не указан' };

export async function projectEstimateWorkbook(snapshot: BomSnapshot, report: ProjectEstimateDto) {
  const book = new ExcelJS.Workbook(), stamp = new Date();
  book.creator = 'АСУ-Оптимизация'; book.created = stamp;
  page(book, 'Расчёт', [
    ['Ключ строки', 33], ['Статья', 20], ['Наименование', 35], ['Артикул', 20], ['Исполнение', 38], ['Точное количество', 22], ['Запас, б.п.', 14],
    ['Округление запаса вверх', 22], ['Цена в мин. ед.', 20], ['Валюта', 12], ['НДС', 16], ['Дата цены', 17],
    ['Источник цены', 27], ['Условия цены', 30], ['Сумма в мин. ед.', 25], ['Недостающие данные', 24],
  ], report.lines.map(row => [
    row.key, kinds[row.kind], row.name, row.article ?? null, row.execution ?? null, row.exactQuantity, row.reserveBasisPoints ?? null,
    row.reserveRoundWhole === undefined ? null : row.reserveRoundWhole ? 'Да' : 'Нет',
    row.price?.unitMinor.toString() ?? null, row.price?.currency ?? null, row.price ? vat[row.price.vat] : null,
    row.price?.date ?? null, row.price?.source ?? null, row.price?.conditions ?? null, row.amountMinor,
    row.issue === 'unknownQuantity' ? 'Количество неизвестно' : row.issue === 'unknownPrice' ? 'Цена неизвестна' : null,
  ]));
  const excluded = new Set(report.excludedMaterials);
  page(book, 'Исходные позиции', [
    ['Ключ строки', 33], ['Вид', 17], ['Наименование', 30], ['Артикул', 20], ['Исполнение', 42], ['ID позиции', 37],
    ['Обозначение', 34], ['Количество', 17], ['Ед.', 9], ['Основание количества', 46], ['Исключено из варианта', 20],
  ], snapshot.items.flatMap(item => item.sources.map(source => [
    item.key, bomKindLabels[item.kind], item.name, item.article, item.execution, source.id, source.designation,
    source.quantity, bomUnitLabels[item.unit], source.quantityBasis, excluded.has(item.key) ? 'Да' : 'Нет',
  ])));
  page(book, 'Предпосылки', [['Поле', 28], ['Значение', 90]], [
    ['Проект', snapshot.project.name], ['Код проекта', snapshot.project.code], ['Вариант', report.name],
    ['Сформировано (UTC)', stamp.toISOString()], ['Данные расчёта', report.complete ? 'Заполнены' : 'Неполные'],
    ...report.subtotals.map(row => [`Известная часть: ${row.currency}, ${vat[row.vat]}`, row.knownAmountMinor]),
    ...snapshot.assumptions.slice(1, -1).map((assumption, index) => [`Источник ${index + 1}`, assumption]),
    ...report.assumptions.map((assumption, index) => [`Правило расчёта ${index + 1}`, assumption]),
  ]);
  return Buffer.from(await book.xlsx.writeBuffer());
}

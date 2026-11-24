import ExcelJS from 'exceljs';
import { controlLoopOperatorLabels, controlLoopResetLabels, controlLoopRuleLabels,
  type ControlLoopHistory } from '../contracts/controlLoops';

function sheet(book: ExcelJS.Workbook, title: string, columns: Array<[string, number]>, rows: ExcelJS.CellValue[][]) {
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

export async function controlLoopWorkbook({ revision, reviews }: ControlLoopHistory) {
  const book = new ExcelJS.Workbook();
  book.creator = 'АСУ-Оптимизация';
  book.created = new Date(revision.createdAt);
  const { content, references } = revision;
  const labels = new Map([...references.signals, ...(references.unlinkedSignals ?? [])].map(row => [row.id, row.label]));
  const label = (id: string) => labels.get(id) ?? id;
  const state = (value: boolean) => value ? '1' : '0';
  sheet(book, 'Матрица', [
    ['ID требования', 39], ['Вид', 17], ['Наименование', 34], ['Сигнал условия', 32], ['ID сигнала условия', 39],
    ['Сравнение', 12], ['Порог или состояние', 18], ['Ед.', 9], ['Ожидаемое действие', 41], ['ID сигнала действия', 39],
    ['Значение действия', 18], ['Ед. действия', 12], ['Задержка, мс', 15], ['Сброс', 24], ['Режим', 24],
  ], content.rules.map(rule => {
    const { condition, action } = rule;
    return [
      rule.id, controlLoopRuleLabels[rule.kind], rule.name, label(condition.signalId), condition.signalId,
      condition.kind === 'threshold' ? controlLoopOperatorLabels[condition.operator] : '=',
      condition.kind === 'threshold' ? condition.value : state(condition.value),
      condition.kind === 'threshold' ? condition.unit : null,
      action?.kind === 'notify' ? action.message : action ? label(action.signalId) : null,
      action && action.kind !== 'notify' ? action.signalId : null,
      action?.kind === 'value' ? action.value : action?.kind === 'state' ? state(action.value) : null,
      action?.kind === 'value' ? action.unit : null,
      rule.kind === 'setpoint' ? null : rule.delayMs, rule.reset ? controlLoopResetLabels[rule.reset] : null, rule.mode ?? 'Все',
    ];
  }));
  sheet(book, 'Сигналы', [
    ['ID', 39], ['Обозначение', 38], ['Тип', 10], ['ID устройства', 16], ['ID подтверждения диапазона', 39],
    ['Состояние при записи', 24], ['Мин.', 15], ['Макс.', 15], ['Ед.', 10], ['Мин. в СИ', 15], ['Макс. в СИ', 15], ['Ед. СИ', 12],
  ], [
    ...references.signals.map(({ id, label, ioType, deviceId, range }) => [
      id, label, ioType, deviceId, range?.id, !range ? 'Без подтверждения' : {
        confirmed: 'Подтверждено', stale: 'Устарел', needs_review: 'Требует проверки', not_confirmed: 'Без подтверждения',
      }[range.state], range?.value.min, range?.value.max, range?.value.unit, range?.value.siMin, range?.value.siMax, range?.value.siUnit,
    ]),
    ...(references.unlinkedSignals ?? []).map(signal => [signal.id, signal.label, null, null, null, 'Связь потеряна']),
  ]);
  sheet(book, 'Версия', [['Поле', 33], ['Значение', 83]], [
    ['Проект №', revision.projectId], ['Контур', revision.code], ['Наименование', content.name],
    ['ID контура', revision.loopId], ['Версия', revision.version], ['ID версии', revision.id], ['Сохранено (UTC)', revision.createdAt],
    ['Автор №', revision.actorId], ['Источник требования', content.source.title], ['Ревизия источника', content.source.revision],
    ['Версия документа №', content.source.documentVersionId], ['Документ', references.source?.label],
    ...references.devices.map(device => ['Устройство № ' + device.id, device.label]),
    ...(references.unlinked ?? []).map(value => ['Связь потеряна', value]),
  ]);
  sheet(book, 'Подтверждения', [['Пользователь №', 18], ['Дата (UTC)', 27], ['Обоснование', 85], ['ID записи', 39]],
    reviews.map(review => [review.actorId, review.reviewedAt, review.note, review.id]));
  return Buffer.from(await book.xlsx.writeBuffer());
}

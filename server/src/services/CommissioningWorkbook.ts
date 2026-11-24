import ExcelJS from 'exceljs';
import { commissioningStageLabels, commissioningStatusLabels } from '../contracts/commissioning';
import type { ProjectCommissioning } from './ProjectCommissioning';

import { addEngineeringWorksheet } from './EngineeringWorksheet';

type Protocol = Awaited<ReturnType<ProjectCommissioning['report']>>;

export async function commissioningWorkbook({ sheet, attempts }: Protocol) {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'АСУ-Оптимизация';
  workbook.created = new Date(sheet.createdAt);
  addEngineeringWorksheet(workbook, 'Лист испытаний', [
    ['Поле', 28], ['Значение', 80],
  ], [
    ['Проект №', sheet.projectId], ['Этап', commissioningStageLabels[sheet.stage]], ['Лист', sheet.name],
    ['ID листа', sheet.sheetId], ['Версия листа', sheet.version], ['Автор №', sheet.actorId], ['Создан (UTC)', sheet.createdAt],
    ['Номер выпуска', sheet.release.number], ['Наименование выпуска', sheet.release.name], ['ID выпуска', sheet.release.id],
  ]);
  addEngineeringWorksheet(workbook, 'Протокол', [
    ['ID пункта', 39], ['Пункт', 32], ['Ожидается', 42], ['Сигнал', 34], ['Цепь', 26], ['Требование', 32],
    ['Статус', 20], ['Фактический результат', 38], ['Исполнитель', 26], ['Выполнено (UTC)', 29], ['Свидетельство', 40],
    ['Замечание', 45], ['Версия исходного результата', 22], ['ID результата', 39],
  ], sheet.cases.map(({ id, basis, status, attempt }) => [
    id, basis.item.name, basis.item.expected, basis.signal?.name ?? basis.signal?.designation, basis.circuit?.label,
    basis.requirement && `${basis.requirement.code} · версия ${basis.requirement.version} · ${basis.requirement.rule.name}`,
    commissioningStatusLabels[status], attempt?.actual, attempt?.performer.name, attempt?.performedAt,
    attempt?.evidence && `${attempt.evidence.name} · версия ${attempt.evidence.versionNumber} · ${attempt.evidence.filename}`,
    attempt?.note, attempt?.sheetVersion, attempt?.id,
  ]));
  addEngineeringWorksheet(workbook, 'Попытки версии', [
    ['ID пункта', 39], ['ID попытки', 39], ['Номер', 12], ['Результат', 19], ['Фактически', 42], ['Исполнитель', 27],
    ['Выполнено (UTC)', 29], ['Документ', 32], ['Версия документа', 17], ['ID версии документа', 19],
    ['SHA-256', 67], ['Замечание', 45], ['Записано (UTC)', 29], ['Автор записи №', 17],
  ], attempts.map(attempt => [
    attempt.caseId, attempt.id, attempt.sequence, commissioningStatusLabels[attempt.outcome], attempt.actual,
    attempt.performer.name, attempt.performedAt, attempt.evidence?.name, attempt.evidence?.versionNumber, attempt.evidence?.id,
    attempt.evidence?.sha256, attempt.note, attempt.recordedAt, attempt.actorId,
  ]));
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

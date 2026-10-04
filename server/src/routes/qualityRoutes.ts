import { NextFunction, Request, Response, Router } from 'express';
import ExcelJS from 'exceljs';
import { QueryTypes, Sequelize } from 'sequelize';
import { z } from 'zod';
import { numericId } from '../contracts/devices';
import { qualityExclusionSchema, qualityPolicySchema } from '../contracts/quality';
import { validated } from '../middleware/apiValidation';
import { ApiError } from '../errors/ApiError';
import { ProjectQuality } from '../services/ProjectQuality';

export function createQualityRouter(database: Sequelize) {
  const router = Router(), quality = new ProjectQuality(database);
  const ids = (req: Request) => validated(z.object({ projectId: numericId }), req.params);
  const run = (action: (req: Request, res: Response) => Promise<void>) => async (req: Request, res: Response, next: NextFunction) => { try { await action(req, res); } catch (error) { next(error); } };
  router.get('/:projectId/quality', run(async (req, res) => {
    const { projectId } = ids(req);
    const query = validated(z.object({ limit: z.coerce.number().int().min(1).max(200).default(25), offset: z.coerce.number().int().min(0).default(0), severity: z.enum(['error', 'warning']).optional(), showExcluded: z.enum(['true', 'false']).default('true') }).strict(), req.query);
    res.json(await quality.report(projectId, query.limit, query.offset, query.severity, query.showExcluded === 'true'));
  }));
  router.get('/:projectId/quality/policy', run(async (req, res) => { res.json(await quality.policy(ids(req).projectId)); }));
  router.put('/:projectId/quality/policy', run(async (req, res) => { const input = validated(qualityPolicySchema, req.body); res.json(await quality.savePolicy(ids(req).projectId, input.rules, input.expectedUpdatedAt, req.user!.id)); }));
  router.put('/:projectId/quality/devices/:deviceId/exclusions', run(async (req, res) => {
    const { projectId, deviceId } = validated(z.object({ projectId: numericId, deviceId: numericId }), req.params);
    const input = validated(qualityExclusionSchema, req.body);
    await quality.exclude(projectId, deviceId, input.ruleId, input.reason, req.user!.id); res.status(204).end();
  }));
  router.delete('/:projectId/quality/devices/:deviceId/exclusions/:ruleId', run(async (req, res) => {
    const { projectId, deviceId, ruleId } = validated(z.object({ projectId: numericId, deviceId: numericId, ruleId: qualityExclusionSchema.shape.ruleId }), req.params);
    await quality.exclude(projectId, deviceId, ruleId, null, req.user!.id); res.status(204).end();
  }));
  router.post('/:projectId/quality/runs', run(async (req, res) => { validated(z.object({}).strict(), req.body); res.status(201).json(await quality.saveRun(ids(req).projectId, req.user!.id)); }));
  router.get('/:projectId/quality/runs', run(async (req, res) => {
    const { projectId } = ids(req); await quality.policy(projectId);
    const query = validated(z.object({ limit: z.coerce.number().int().min(1).max(100).default(25), offset: z.coerce.number().int().min(0).default(0) }).strict(), req.query);
    const replacements = { projectId, ...query };
    const [{ total }] = await database.query<{ total: number }>('SELECT COUNT(*) AS total FROM project_quality_runs WHERE project_id=:projectId', { replacements, type: QueryTypes.SELECT });
    const items = await database.query('SELECT id,fingerprint,created_by AS createdBy,created_at AS createdAt FROM project_quality_runs WHERE project_id=:projectId ORDER BY created_at DESC,id DESC LIMIT :limit OFFSET :offset', { replacements, type: QueryTypes.SELECT });
    res.json({ items, total, ...query });
  }));
  router.get('/:projectId/quality/runs/:runId', run(async (req, res) => {
    const { projectId } = ids(req), runId = validated(z.string().uuid(), req.params.runId);
    const [row] = await database.query<{ report_json: string; fingerprint: string }>('SELECT report_json,fingerprint FROM project_quality_runs WHERE project_id=:projectId AND id=:runId', { replacements: { projectId, runId }, type: QueryTypes.SELECT });
    if (!row) throw new ApiError(404, 'QUALITY_RUN_NOT_FOUND', 'Сохранённая проверка не найдена в проекте');
    const current = await quality.fullReport(projectId);
    res.json({ id: runId, report: JSON.parse(row.report_json) as unknown, stale: row.fingerprint !== current.fingerprint, currentFingerprint: current.fingerprint });
  }));
  router.get('/:projectId/quality/export', run(async (req, res) => {
    const report = await quality.fullReport(ids(req).projectId), workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Проверки', { views: [{ state: 'frozen', ySplit: 1 }] });
    sheet.addRow(['Обозначение', 'Правило', 'Важность', 'Проблема', 'Исключение', 'Причина исключения']);
    for (const issue of report.issues) {
      const row = sheet.addRow([issue.designation, issue.ruleName, issue.severity === 'error' ? 'Ошибка' : 'Предупреждение', issue.message, issue.excluded ? 'Да' : 'Нет', issue.exclusionReason]);
      row.getCell(1).numFmt = '@';
    }
    sheet.columns.forEach(column => { column.width = 32; }); sheet.getRow(1).font = { bold: true };
    const meta = workbook.addWorksheet('Область проверки');
    meta.addRows([['Проект', report.projectId], ['Проверено', report.checkedAt], ['Версия данных', report.fingerprint], ['Активных правил', report.enabledRules], ['Проверенных устройств', report.checkedDevices], ['Всего устройств', report.devices]]);
    res.setHeader('Cache-Control', 'private, no-store');
    res.attachment(`quality-project-${report.projectId}.xlsx`).type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').send(Buffer.from(await workbook.xlsx.writeBuffer()));
  }));
  return router;
}

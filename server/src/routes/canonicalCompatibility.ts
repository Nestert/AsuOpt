import { NextFunction, Request, RequestHandler, Response, Router } from 'express';
import { QueryTypes, Sequelize } from 'sequelize';
import { z } from 'zod';
import { CanonicalSignalCatalog } from '../services/CanonicalSignalCatalog';
import { guardProject, isReadMethod } from '../middleware/projectAccess';
import { requireAdmin } from '../middleware/auth';
import { ApiError } from '../errors/ApiError';
import { ProjectDeviceReader } from '../services/ProjectDeviceReader';
import { ProjectDeviceWriter } from '../services/ProjectDeviceWriter';
import { batchApplySchema, batchPreviewSchema, createDeviceSchema, DeviceDetail, kipPatchSchema, numericId, selectedDeviceIds, updateDeviceSchema, zraPatchSchema, signalDefinitionCreateSchema, signalDefinitionPatchSchema } from '../contracts/devices';

type Family = 'references' | 'devices' | 'kip' | 'zra' | 'signals';
const object = z.record(z.string(), z.unknown());

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  const fieldErrors: Record<string, string[]> = {};
  for (const issue of result.error.issues) (fieldErrors[issue.path.join('.') || '_root'] ??= []).push(issue.message);
  throw new ApiError(400, 'VALIDATION_ERROR', 'Проверьте параметры запроса', undefined, fieldErrors);
}

/** No implicit default project or lookup by device ID: all supplied contexts must agree. */
function projectId(req: Request): number {
  const values = [req.query.projectId, req.body?.projectId, req.body?.reference?.projectId].filter((value) => value !== undefined);
  if (!values.length) throw new ApiError(400, 'PROJECT_REQUIRED', 'Укажите projectId');
  const ids = values.map((value) => parse(numericId, value));
  if (ids.some((id) => id !== ids[0])) throw new ApiError(400, 'PROJECT_CONTEXT_CONFLICT', 'Контекст проекта в запросе не совпадает');
  return ids[0];
}
const run = (action: (_req: Request, _res: Response) => Promise<void>): RequestHandler => (req, res, next) => { action(req, res).catch(next); };
const full = (detail: DeviceDetail) => ({ reference: detail.device, kip: detail.kip, zra: detail.zra, dataType: detail.device.dataCategory });
const legacyDevice = (device: DeviceDetail['device']) => ({ ...device, deviceDesignation: device.posDesignation, parentId: device.parentDeviceReferenceId });
const actor = (req: Request) => ({ actorId: req.user!.id, requestId: req.requestId, source: 'legacy-api' });
const version = (body: unknown) => parse(z.object({ expectedUpdatedAt: z.string().nullable() }), body).expectedUpdatedAt;

/** After migration these URLs use DeviceReference IDs, including /devices. They
 * never guess the identity from the retired Device table or numeric equality.
 * Unmigrated databases retain their existing handlers during the rehearsal.
 */
export function createCanonicalCompatibility(database: Sequelize, family: Family): RequestHandler {
  const router = Router();
  const reader = new ProjectDeviceReader(database);
  const writer = new ProjectDeviceWriter(database);
  const gate = guardProject(database, projectId, req =>
    isReadMethod(req.method) || (req.method === 'POST' && /^\/by-ids\/?$/i.test(req.path)) ? 'read' : 'edit');
  router.use((req, res, next) => {
    const catalogRoot = family === 'signals' && !/^\/(?:summary(?:\/|$)|device\/|assign(?:\/|$))/i.test(req.path);
    const retired = req.method === 'DELETE' && /^\/(?:clear|duplicates)\/?$/i.test(req.path);
    if (catalogRoot || retired) { next(); return; }
    gate(req, res, next);
  });
  const listOptions = z.object({
    limit: z.coerce.number().int().min(1).max(1000).default(100), offset: z.coerce.number().int().min(0).max(Number.MAX_SAFE_INTEGER).default(0),
    sort: z.enum(['posDesignation', 'deviceType', 'description', 'systemCode', 'createdAt', 'updatedAt']).default('posDesignation'),
    order: z.enum(['ASC', 'DESC', 'asc', 'desc']).default('ASC').transform((value) => value.toUpperCase() as 'ASC' | 'DESC'),
    q: z.string().trim().max(255).optional(), deviceType: z.string().max(255).optional(),
    systemCode: z.string().max(255).optional(), dataCategory: z.enum(['kip', 'zra', 'unknown']).optional(),
  });
  const optionsFor = (value: unknown) => { const options = parse(listOptions, value); return { ...options, order: options.order ?? 'ASC' as const }; };
  const getList = async (req: Request) => reader.list(projectId(req), optionsFor({ ...req.query, q: req.query.q ?? req.query.query }));
  if (family === 'references' || family === 'devices') {
    router.get('/', run(async (req, res) => {
      if (family === 'devices') {
        const page = parse(z.coerce.number().int().positive().max(1000000), req.query.page ?? 1);
        const options = optionsFor({ ...req.query, limit: req.query.limit ?? 50 });
        const result = await reader.list(projectId(req), { ...options, offset: (page - 1) * options.limit });
        res.json({ devices: result.items.map(legacyDevice), pagination: { total: result.total, page, limit: result.limit, totalPages: Math.ceil(result.total / result.limit) } });
      } else {
        const result = await getList(req);
        if (result.total > result.items.length) res.setHeader('X-Items-Limited', 'true');
        res.json(req.query.limit !== undefined || req.query.offset !== undefined ? result : result.items);
      }
    }));
    router.get('/search', run(async (req, res) => {
      if (family === 'devices') {
        const page = parse(z.coerce.number().int().positive().max(1000000), req.query.page ?? 1);
        const options = optionsFor({ ...req.query, q: req.query.q ?? req.query.query, limit: req.query.limit ?? 50 });
        const result = await reader.list(projectId(req), { ...options, offset: (page - 1) * options.limit });
        res.json({ devices: result.items.map(legacyDevice), pagination: { total: result.total, page, limit: result.limit, totalPages: Math.ceil(result.total / result.limit) } });
      } else { const result = await getList(req); if (result.total > result.items.length) res.setHeader('X-Items-Limited', 'true'); res.json(result.items); }
    }));
    router.delete(['/clear','/duplicates'], requireAdmin, (_req, _res, next) => next(new ApiError(410, 'LEGACY_OPERATION_RETIRED', 'Глобальная очистка и удаление дубликатов выведены из старого API')));
    if (family === 'devices') router.get('/:parentId/children', run(async (req, res) => {
      const project = projectId(req); const parent = parse(numericId, req.params.parentId);
      await reader.detail(project, parent);
      const result = await reader.list(project, { ...optionsFor(req.query), parentDeviceReferenceId: parent });
      if (result.total > result.items.length) res.setHeader('X-Items-Limited', 'true');
      res.json(result.items.map(legacyDevice));
    }));
    router.get('/tree', run(async (req, res) => {
      const result = await reader.list(projectId(req), optionsFor({ ...req.query, limit: req.query.maxNodes ?? 1000 }));
      const groups = new Map<string, { id: string; name: string; children: unknown[] }>();
      for (const rawDevice of result.items) {
        const device = rawDevice as DeviceDetail['device'];
        const system = String(device.systemCode?.trim() || '');
        const key = JSON.stringify([system, device.deviceType]);
        if (!groups.has(key)) groups.set(key, { id: `group:${key}`, name: `${system || 'Без системы'} / ${device.deviceType}`, children: [] });
        groups.get(key)!.children.push({ id: device.id, name: device.posDesignation, description: device.description, type: device.deviceType, isLeaf: true });
      }
      if (result.total > result.items.length) res.setHeader('X-Items-Limited', 'true');
      res.json([...groups.values()]);
    }));
    router.post('/by-ids', run(async (req, res) => {
      const project = projectId(req); const ids = parse(selectedDeviceIds, req.body?.ids);
      const items = [];
      for (const id of ids) items.push(full(await reader.detail(project, id) as DeviceDetail));
      res.json(items);
    }));
    const batch = (req: Request) => {
      const body = parse(z.object({ ids: selectedDeviceIds, updates: object.default({}), kipUpdates: object.default({}), zraUpdates: object.default({}) }), req.body);
      const operations = (values: Record<string, unknown>) => Object.fromEntries(Object.entries(values).map(([field, value]) => [field, value === null ? { operation: 'clear' } : { operation: 'set', value }]));
      return parse(batchPreviewSchema, { deviceIds: body.ids, changes: { device: operations(body.updates), kip: operations(body.kipUpdates), zra: operations(body.zraUpdates) } });
    };
    router.post('/batch/preview', run(async (req, res) => { res.json(await writer.previewBatch(projectId(req), batch(req))); }));
    router.put('/batch', run(async (req, res) => {
      const input = batch(req);
      if (!req.body.previewToken) throw new ApiError(409, 'BATCH_PREVIEW_REQUIRED', 'Сначала проверьте изменения через /batch/preview');
      const parsed = parse(batchApplySchema, { ...input, previewToken: req.body.previewToken });
      res.json(await writer.applyBatch(projectId(req), parsed, parsed.previewToken, actor(req)));
    }));
    router.get('/:id', run(async (req, res) => {
      const detail = await reader.detail(projectId(req), parse(numericId, req.params.id)) as DeviceDetail;
      res.json(family === 'references' ? full(detail) : legacyDevice(detail.device));
    }));
    router.post('/', run(async (req, res) => {
      const project = projectId(req);
      const body = parse(object, req.body);
      const reference = parse(object, family === 'references' ? body.reference : body);
      const fields = { ...reference }; delete fields.projectId; delete fields.expectedUpdatedAt;
      if (family === 'devices') {
        fields.posDesignation = fields.deviceDesignation; delete fields.deviceDesignation;
        if (fields.parentId !== undefined) { fields.parentDeviceReferenceId = fields.parentId; delete fields.parentId; }
      }
      const input = parse(createDeviceSchema, { device: { ...fields, dataCategory: body.dataType ?? fields.dataCategory ?? 'unknown' }, ...(body.kip ? { kip: body.kip } : {}), ...(body.zra ? { zra: body.zra } : {}) });
      const detail = await writer.create(project, input, actor(req)) as DeviceDetail;
      res.status(201).json(family === 'references' ? full(detail) : legacyDevice(detail.device));
    }));
    router.put('/:id', run(async (req, res) => {
      const { expectedUpdatedAt, clearPreviousParameters, kip, zra, ...device } = parse(object, req.body); delete device.projectId;
      if (family === 'devices') {
        if (device.deviceDesignation !== undefined) { device.posDesignation = device.deviceDesignation; delete device.deviceDesignation; }
        if (device.parentId !== undefined) { device.parentDeviceReferenceId = device.parentId; delete device.parentId; }
      }
      const input = parse(updateDeviceSchema, { expectedUpdatedAt, clearPreviousParameters, device, ...(kip === undefined ? {} : { kip }), ...(zra === undefined ? {} : { zra }) });
      const detail = await writer.update(projectId(req), parse(numericId, req.params.id), input, actor(req)) as DeviceDetail;
      res.json(family === 'references' ? { message: 'Устройство обновлено', device: detail.device } : legacyDevice(detail.device));
    }));
    router.delete('/:id', run(async (req, res) => {
      await writer.remove(projectId(req), parse(numericId, req.params.id), version(req.body), actor(req)); res.json({ message: 'Устройство удалено' });
    }));
  }
  if (family === 'kip' || family === 'zra') {
    const table = family === 'kip' ? 'kips' : 'zras';
    const records = async (req: Request, id?: number) => {
      const project = projectId(req); await reader.groups(project);
      const rows = await database.query<Record<string, unknown> & { deviceReferenceId: number }>(`SELECT p.* FROM ${table} p JOIN device_references r ON r.id=p.deviceReferenceId
        WHERE r.project_id=:projectId ${id === undefined ? '' : 'AND p.id=:id'} ORDER BY p.id LIMIT 1000`, { replacements: { projectId: project, id }, type: QueryTypes.SELECT });
      if (id !== undefined && !rows.length) throw new ApiError(404, 'PARAMETERS_NOT_FOUND', 'Параметры не найдены в выбранном проекте');
      const references = rows.length ? await database.query<Record<string, unknown> & { id: number; project_id: number }>('SELECT * FROM device_references WHERE project_id=:projectId AND id IN (:ids)', { replacements: { projectId: project, ids: rows.map((row) => row.deviceReferenceId) }, type: QueryTypes.SELECT }) : [];
      const byId = new Map(references.map(({ project_id, ...reference }) => [reference.id, { ...reference, projectId: project_id }]));
      return { project, rows: rows.map((row) => ({ ...row, deviceReference: byId.get(row.deviceReferenceId) })) };
    };
    router.get('/', run(async (req, res) => { const { rows } = await records(req); if (rows.length === 1000) res.setHeader('X-Items-Limited', 'true'); res.json(rows); }));
    router.get('/:id', run(async (req, res) => { const { rows } = await records(req, parse(numericId, req.params.id)); res.json(rows[0]); }));
    router.put('/:id', run(async (req, res) => {
      const { project, rows } = await records(req, parse(numericId, req.params.id));
      const { expectedUpdatedAt, ...patch } = parse(object, req.body); delete patch.projectId;
      const parameters = parse(family === 'kip' ? kipPatchSchema : zraPatchSchema, patch);
      const detail = await writer.update(project, rows[0].deviceReferenceId, parse(updateDeviceSchema, { expectedUpdatedAt, device: {}, [family]: parameters }), actor(req));
      res.json({ message: 'Параметры обновлены', [family]: detail[family] });
    }));
  }
  if (family === 'signals') {
    router.get('/summary', run(async (req, res) => { const counts = await reader.summary(projectId(req)); res.json(Object.entries(counts).map(([type, totalCount]) => ({ type, totalCount }))); }));
    const assignments = (detail: DeviceDetail) => detail.signals.map(({ name, type, ...assignment }) => ({ ...assignment, deviceReferenceId: assignment.deviceId, signal: { id: assignment.signalId, name, type } }));
    router.get('/device/:deviceId', run(async (req, res) => { res.json(assignments(await reader.detail(projectId(req), parse(numericId, req.params.deviceId)) as DeviceDetail)); }));
    router.post('/assign', run(async (req, res) => {
      const input = parse(z.object({ deviceId: numericId, signalId: numericId, count: z.number().int().min(0).max(1000000) }), req.body);
      const detail = await writer.assignSignal(projectId(req), input.deviceId, input.signalId, input.count, actor(req)) as DeviceDetail;
      res.json(assignments(detail).find((item) => item.signalId === input.signalId));
    }));
    router.delete('/device/:deviceId/signal/:signalId', run(async (req, res) => {
      await writer.unassignSignal(projectId(req), parse(numericId, req.params.deviceId), parse(numericId, req.params.signalId), actor(req)); res.json({ message: 'Назначение удалено' });
    }));
    const catalog = new CanonicalSignalCatalog(database);
    const catalogOptions = z.object({
      limit: z.coerce.number().int().positive().max(1000).default(1000), offset: z.coerce.number().int().min(0).default(0),
      sort: z.enum(['type','name','createdAt','updatedAt','totalCount']).default('type'),
      order: z.enum(['ASC','DESC','asc','desc']).default('ASC').transform((value) => value.toUpperCase() as 'ASC' | 'DESC'),
      q: z.string().trim().max(255).optional(), type: z.enum(['AI','AO','DI','DO']).optional(),
      filterByProject: z.enum(['true','false']).optional(),
    });
    const catalogList = run(async (req, res) => {
      const options = parse(catalogOptions, { ...req.query, ...(req.params.type ? { type: req.params.type } : {}) });
      const result = await catalog.list({ ...options, order: options.order ?? 'ASC', projectId: req.query.projectId === undefined ? undefined : projectId(req), accessUserId: req.user!.id, assignedOnly: options.filterByProject === 'true' });
      if (result.total > result.items.length) res.setHeader('X-Items-Limited', 'true');
      res.json(req.query.limit !== undefined || req.query.offset !== undefined ? result : result.items);
    });
    router.get('/', catalogList); router.get('/type/:type', catalogList);
    router.post('/', requireAdmin, run(async (req, res) => { res.status(201).json(await catalog.save(parse(signalDefinitionCreateSchema, req.body), undefined, req.user!.id)); }));
    router.put('/:id', requireAdmin, run(async (req, res) => { res.json(await catalog.save(parse(signalDefinitionPatchSchema, req.body), parse(numericId, req.params.id), req.user!.id)); }));
    router.delete('/clear', requireAdmin, (_req, _res, next) => next(new ApiError(410, 'LEGACY_OPERATION_RETIRED', 'Глобальная очистка сигналов выведена из старого API')));
    router.delete('/:id', requireAdmin, run(async (req, res) => { await catalog.remove(parse(numericId, req.params.id)); res.json({ message: 'Сигнал удалён' }); }));
  }
  // Never fall through to an unscoped legacy mutation after migration.
  router.use((_req, _res, next) => next(new ApiError(410, 'LEGACY_OPERATION_RETIRED', 'Используйте соответствующую проектную операцию API v2')));
  return (req: Request, res: Response, next: NextFunction) => {
    database.query<{ version: number }>("SELECT version FROM schema_migrations", { type: QueryTypes.SELECT })
      .then((versions) => { if (versions.some((row) => row.version === 7)) router(req, res, next);
        else if (versions.length) next(new ApiError(503, 'MIGRATION_REQUIRED', 'Для адаптеров требуется миграция 007'));
        else next(); })
      .catch((error: unknown) => {
        // Absence of the migration registry is an expected legacy schema, all
        // other failures (including a locked DB) must not enable old writes.
        if (error instanceof Error && /no such table: schema_migrations/.test(error.message)) {
          database.query<{ name: string }>('PRAGMA table_info(device_signals)', { type: QueryTypes.SELECT }).then((columns) => {
            if (columns.some((column) => column.name === 'deviceReferenceId')) next(new ApiError(503, 'MIGRATION_STATE_INVALID', 'Основная модель уже создана, но журнал миграций отсутствует'));
            else next();
          }).catch(next);
        }
        else next(error);
      });
  };
}

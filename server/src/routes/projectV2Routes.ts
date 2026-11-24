import { createEngineeringExchangeRouter } from './engineeringExchangeRoutes';
import { v2ProjectAccess } from '../middleware/projectAccess';
import { createEngineeringRangeRouter } from './engineeringRangeRoutes';
import { createControlLoopRouter } from './controlLoopRoutes';
import { createSavedDeviceViewRouter } from './savedDeviceViewRoutes';
import { createCommissioningRouter } from './commissioningRoutes';
import { createProjectCollaborationRouter } from './projectCollaborationRoutes';
import { createProjectMemberRouter } from './projectMemberRoutes';
import { createProjectBomRouter } from './projectBomRoutes';
import { createProjectRevisionRouter } from './projectRevisionRoutes';
import { createIoPlacementRouter } from './ioPlacementRoutes';
import { createWiringRouter } from './wiringRoutes';
import { defaultStorageRoot, projectCopyHandler } from './projectCopyHandler';
import { createProjectRemovalRouter } from './maintenanceRoutes';
import { ProjectMetadataService } from '../services/ProjectMetadataService';
import { documentComparisons } from '../services/DocumentComparisons';
import { createExportV2Router } from './exportV2Routes';
import { createImportV2Router } from './importV2Routes';
import { createSignalInstanceRouter } from './signalInstanceRoutes';
import { createJobCenterRouter } from './jobCenterRoutes';
import { createDocumentV2Router } from './documentV2Routes';
import { createProjectSchema, updateProjectSchema, projectListSchema, projectParamsSchema } from '../contracts/projects';
import { CanonicalSignalCatalog } from '../services/CanonicalSignalCatalog';
import { validated } from '../middleware/apiValidation';
import { Router, Request, Response, NextFunction } from 'express';
import { Sequelize } from 'sequelize';
import { z } from 'zod';
import { sequelize } from '../config/database';
import { authenticateToken } from '../middleware/auth';
import { ProjectDeviceReader } from '../services/ProjectDeviceReader';
import { ProjectDeviceWriter } from '../services/ProjectDeviceWriter';
import { assignSignalSchema, autoAssignSchema, batchApplySchema, batchPreviewSchema, createDeviceSchema, deleteDeviceSchema, numericId, updateDeviceSchema, signalListOptionsSchema } from '../contracts/devices';
import { deviceFacetFieldSchema, deviceFilterSchema, deviceTableSortSchema, queryFacetSchema, queryBooleanSchema, queryConditionsSchema, validSystemFilter } from '../contracts/deviceFilters';
import { createDeviceDocumentRouter } from './deviceDocumentRoutes';
import { createDeviceAuditRouter } from './deviceAuditRoutes';
import { createQualityRouter } from './qualityRoutes';
import { createDeviceTemplateRouter } from './deviceTemplateRoutes';
import { createSignalRuleRouter } from './signalRuleRoutes';

const idSchema = numericId;
const listSchema = deviceFilterSchema.extend({
  limit: z.coerce.number().int().min(1).max(500).default(100),
  offset: z.coerce.number().int().min(0).max(Number.MAX_SAFE_INTEGER).default(0),
  sort: deviceTableSortSchema.default('posDesignation'),
  order: z.enum(['ASC', 'DESC', 'asc', 'desc']).default('ASC').transform((value) => value.toUpperCase() as 'ASC' | 'DESC'),
  q: z.string().trim().max(255).optional(),
  deviceType: z.string().max(255).optional(),
  dataCategory: z.enum(['kip', 'zra', 'unknown']).optional(),
  systemCode: z.string().max(255).optional(),
  noSystem: z.enum(['true', 'false']).optional().transform((value) => value === 'true'),
  facet: queryFacetSchema, conditions: queryConditionsSchema, hasSignals: queryBooleanSchema, hasDocuments: queryBooleanSchema,
}).strict().refine(validSystemFilter, {
  message: 'Выберите систему или фильтр «Без системы»', path: ['systemCode'],
});

function parse<T>(schema: z.ZodType<T>, value: unknown, req: Request, res: Response): { value: T } | undefined {
  const result = schema.safeParse(value);
  if (result.success) return { value: result.data };
  const fieldErrors: Record<string, string[]> = {};
  for (const issue of result.error.issues) {
    const field = issue.path.join('.') || '_root';
    (fieldErrors[field] ??= []).push(issue.message);
  }
  res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Проверьте параметры запроса', fieldErrors, requestId: req.requestId }, message: 'Проверьте параметры запроса' });
  return undefined;
}

export function createProjectV2Router(database: Sequelize = sequelize, storageRoot = defaultStorageRoot): Router {
  const router = Router();
  const reader = new ProjectDeviceReader(database);
  const writer = new ProjectDeviceWriter(database);
  const catalog = new CanonicalSignalCatalog(database);
  const projects = new ProjectMetadataService(database);
  const comparisons = documentComparisons(database, storageRoot);
  router.use(authenticateToken);
  router.post('/from-template/:projectId', projectCopyHandler(database, storageRoot, false, true));
  router.use(createProjectRemovalRouter(database, storageRoot));
  router.use('/:projectId', v2ProjectAccess(database));
  router.use(createProjectMemberRouter(database));
  router.use(createSavedDeviceViewRouter(database));
  router.use(createProjectCollaborationRouter(database));
  router.use(createEngineeringRangeRouter(database));
  router.use(createControlLoopRouter(database));
  router.use(createCommissioningRouter(database, storageRoot));
  router.use(createQualityRouter(database));
  router.use(createDeviceTemplateRouter(database));
  router.use(createSignalRuleRouter(database));
  router.use(createDeviceAuditRouter(database));
  router.use(createDeviceDocumentRouter(database, storageRoot));
  router.use(createExportV2Router(database));
  router.use(createImportV2Router(database));
  router.use(createDocumentV2Router(database, storageRoot));
  router.use(createProjectRevisionRouter(database, storageRoot));
  router.use(createEngineeringExchangeRouter(database, storageRoot));
  router.use(createProjectBomRouter(database));
  const comparisonParams = z.object({ projectId: numericId, documentId: numericId, comparisonId: numericId });
  router.post('/:projectId/documents/:documentId/comparisons', async (req,res,next) => {
    try { const ids=validated(comparisonParams.omit({comparisonId:true}),req.params); const input=validated(z.object({baseVersionId:numericId,targetVersionId:numericId,requestKey:z.string().uuid().optional()}).strict(),req.body); res.status(202).json(await comparisons.enqueue(ids.projectId,ids.documentId,input.baseVersionId,input.targetVersionId,input.requestKey,undefined,req.user!.id)); } catch(error) { next(error); }
  });
  router.get('/:projectId/documents/:documentId/comparisons/:comparisonId',async (req,res,next)=>{
    try { const ids=validated(comparisonParams,req.params); res.json(await comparisons.get(ids.projectId,ids.documentId,ids.comparisonId)); } catch(error) { next(error); }
  });
  router.use(createJobCenterRouter(database));
  router.use(createSignalInstanceRouter(database));
  router.use(createIoPlacementRouter(database));
  router.use(createWiringRouter(database));
  router.get('/', async (req, res, next) => { try { res.json(await projects.list(validated(projectListSchema, req.query), req.user!.id)); } catch (error) { next(error); } });
  router.post('/', async (req, res, next) => { try { res.status(201).json(await projects.create(validated(createProjectSchema, req.body), req.user!.id)); } catch (error) { next(error); } });
  router.get('/:projectId', async (req, res, next) => { try { const { projectId } = validated(projectParamsSchema, req.params); res.json(await projects.detail(projectId, req.user!.id)); } catch (error) { next(error); } });
  router.put('/:projectId', async (req, res, next) => { try { const { projectId } = validated(projectParamsSchema, req.params); res.json(await projects.update(projectId, validated(updateProjectSchema, req.body), req.user!.id)); } catch (error) { next(error); } });
  router.post('/:projectId/copy', projectCopyHandler(database, storageRoot));
  function mutation<T>(params: z.ZodType, body: z.ZodType<T>, action: (_ids: Record<string, number>, _body: T, _req: Request) => Promise<unknown>, status = 200) {
    return async (req: Request, res: Response, next: NextFunction) => {
      try {
        const ids = parse(params, req.params, req, res);
        if (!ids) return;
        const input = parse(body, req.body, req, res);
        if (!input) return;
        const result = await action(ids.value as Record<string, number>, input.value, req);
        if (status === 204) res.status(204).end();
        else res.status(status).json(result);
      } catch (error) { next(error); }
    };
  }
  const actor = (req: Request) => ({ actorId: req.user!.id, requestId: req.requestId, source: 'api' });
  const projectParams = z.object({ projectId: numericId });
  const deviceParams = projectParams.extend({ deviceId: numericId });
  const signalParams = deviceParams.extend({ signalId: numericId });
  router.post('/:projectId/devices', mutation(projectParams, createDeviceSchema, (ids, body, req) => writer.create(ids.projectId, body, actor(req)), 201));
  router.put('/:projectId/devices/:deviceId', mutation(deviceParams, updateDeviceSchema, (ids, body, req) => writer.update(ids.projectId, ids.deviceId, body, actor(req))));
  router.delete('/:projectId/devices/:deviceId', mutation(deviceParams, deleteDeviceSchema, (ids, body, req) => writer.remove(ids.projectId, ids.deviceId, body.expectedUpdatedAt, actor(req)), 204));
  router.put('/:projectId/devices/:deviceId/signals/:signalId', mutation(signalParams, assignSignalSchema, (ids, body, req) => writer.assignSignal(ids.projectId, ids.deviceId, ids.signalId, body.count, actor(req))));
  router.delete('/:projectId/devices/:deviceId/signals/:signalId', mutation(signalParams, z.object({}).strict().default({}), (ids, _body, req) => writer.unassignSignal(ids.projectId, ids.deviceId, ids.signalId, actor(req)), 204));
  router.post('/:projectId/devices/batch/preview', mutation(projectParams, batchPreviewSchema, (ids, body) => writer.previewBatch(ids.projectId, body)));
  router.post('/:projectId/devices/batch/apply', mutation(projectParams, batchApplySchema, (ids, body, req) => writer.applyBatch(ids.projectId, body, body.previewToken, actor(req))));
  router.post('/:projectId/signals/auto-assign', mutation(projectParams, autoAssignSchema, (ids, body, req) => writer.autoAssign(ids.projectId, body, actor(req))));
  router.get('/:projectId/devices', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const project = parse(idSchema, req.params.projectId, req, res);
      if (!project) return;
      const options = parse(listSchema, req.query, req, res);
      if (!options) return;
      res.json(await reader.list(project.value, { ...options.value, order: options.value.order ?? 'ASC' }));
    } catch (error) { next(error); }
  });
  router.get('/:projectId/devices/groups', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const project = parse(idSchema, req.params.projectId, req, res);
      if (project) res.json(await reader.groups(project.value));
    } catch (error) { next(error); }
  });
  router.get('/:projectId/devices/facets', async (req, res, next) => {
    try {
      const projectId = validated(numericId, req.params.projectId), { field } = validated(z.object({ field: deviceFacetFieldSchema }).strict(), req.query);
      res.json(await reader.facets(projectId, field));
    } catch (error) { next(error); }
  });
  router.get('/:projectId/devices/:deviceId', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const ids = parse(z.object({ projectId: idSchema, deviceId: idSchema }), req.params, req, res);
      if (!ids) return;
      res.json(await reader.detail(ids.value.projectId, ids.value.deviceId));
    } catch (error) { next(error); }
  });
  router.get('/:projectId/signals', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const projectId = validated(numericId, req.params.projectId);
      const schema = signalListOptionsSchema.extend({ assignedOnly: z.enum(['true','false']).default('true') });
      const options = validated(schema, req.query);
      res.json(await catalog.list({ ...options, order: options.order ?? 'ASC', projectId, assignedOnly: options.assignedOnly === 'true' }));
    } catch (error) { next(error); }
  });
  router.get('/:projectId/signals/summary', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const project = parse(idSchema, req.params.projectId, req, res);
      if (!project) return;
      res.json(await reader.summary(project.value));
    } catch (error) { next(error); }
  });
  return router;
}

export default createProjectV2Router();

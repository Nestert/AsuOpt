import { Router } from 'express';
import { Sequelize } from 'sequelize';
import { z } from 'zod';
import { numericId } from '../contracts/devices';
import { auditApplySchema } from '../contracts/deviceAudit';
import { validated } from '../middleware/apiValidation';
import { DeviceAudit } from '../services/DeviceAudit';
import { ProjectDeviceWriter } from '../services/ProjectDeviceWriter';

export function createDeviceAuditRouter(database: Sequelize) {
  const router = Router(), audit = new DeviceAudit(database), writer = new ProjectDeviceWriter(database);
  const params = z.object({ projectId: numericId, deviceId: numericId });
  const operation = z.object({ projectId: numericId, operationId: z.string().uuid() });
  router.get('/:projectId/devices/:deviceId/history', async (req, res, next) => {
    try {
      const ids = validated(params, req.params), query = validated(z.object({ limit: z.coerce.number().int().min(1).max(100).default(20), offset: z.coerce.number().int().min(0).max(10000000).default(0) }).strict(), req.query);
      res.json(await audit.list(ids.projectId, ids.deviceId, query.limit, query.offset));
    } catch (error) { next(error); }
  });
  router.post('/:projectId/operations/:operationId/inverse/preview', async (req, res, next) => {
    try { const ids = validated(operation, req.params); validated(z.object({}).strict(), req.body); res.json(await writer.previewInverse(ids.projectId, ids.operationId)); } catch (error) { next(error); }
  });
  router.post('/:projectId/operations/:operationId/inverse/apply', async (req, res, next) => {
    try {
      const ids = validated(operation, req.params), input = validated(auditApplySchema, req.body);
      res.json(await writer.applyInverse(ids.projectId, ids.operationId, input.previewToken, { actorId: req.user!.id, requestId: req.requestId, source: 'api' }));
    } catch (error) { next(error); }
  });
  return router;
}

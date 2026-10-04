import { Router } from 'express';
import { Sequelize } from 'sequelize';
import { z } from 'zod';
import { numericId } from '../contracts/devices';
import { deviceDocumentSchema } from '../contracts/deviceDocuments';
import { validated } from '../middleware/apiValidation';
import { DeviceDocuments } from '../services/DeviceDocuments';

export function createDeviceDocumentRouter(database: Sequelize) {
  const router = Router(), service = new DeviceDocuments(database);
  const device = z.object({ projectId: numericId, deviceId: numericId }), paging = z.object({ limit: z.coerce.number().int().positive().max(100).default(20), offset: z.coerce.number().int().min(0).max(10000000).default(0) }).strict();
  router.get('/:projectId/devices/:deviceId/documents', async (req, res, next) => { try { const ids = validated(device, req.params), query = validated(paging, req.query); res.json(await service.list(ids.projectId, ids.deviceId, query.limit, query.offset)); } catch (error) { next(error); } });
  router.post('/:projectId/devices/:deviceId/documents', async (req, res, next) => { try { const ids = validated(device, req.params), input = validated(deviceDocumentSchema, req.body); res.status(201).json(await service.add(ids.projectId, ids.deviceId, input, req.user!.id)); } catch (error) { next(error); } });
  router.delete('/:projectId/devices/:deviceId/documents/:linkId', async (req, res, next) => { try { const ids = validated(device.extend({ linkId: numericId }), req.params); res.json(await service.remove(ids.projectId, ids.deviceId, ids.linkId) ?? { removed: true }); } catch (error) { next(error); } });
  router.get('/:projectId/documents/:documentId/devices', async (req, res, next) => { try { const ids = validated(z.object({ projectId: numericId, documentId: numericId }), req.params), query = validated(paging, req.query); res.json(await service.devices(ids.projectId, ids.documentId, query.limit, query.offset)); } catch (error) { next(error); } });
  return router;
}

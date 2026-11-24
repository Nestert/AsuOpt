import { Router, type Request, type RequestHandler, type Response } from 'express';
import type { Sequelize } from 'sequelize';
import { numericId } from '../contracts/devices';
import {
  createSavedDeviceViewSchema, renameSavedDeviceViewSchema, savedDeviceViewIdSchema,
  savedDeviceViewPageSchema, savedDeviceViewVersionSchema,
} from '../contracts/savedDeviceViews';
import { validated } from '../middleware/apiValidation';
import { SavedDeviceViews } from '../services/SavedDeviceViews';

const run = (action: (_req: Request, _res: Response) => Promise<void>): RequestHandler =>
  (req, res, next) => { res.set('Cache-Control', 'private, no-store'); void action(req, res).catch(next); };

export function createSavedDeviceViewRouter(database: Sequelize) {
  const router = Router(), service = new SavedDeviceViews(database);
  const project = (req: Request) => validated(numericId, req.params.projectId);
  const id = (req: Request) => validated(savedDeviceViewIdSchema, req.params.id);

  router.get('/:projectId/device-views', run(async (req, res) => {
    res.json(await service.list(project(req), req.user!.id, validated(savedDeviceViewPageSchema, req.query)));
  }));
  router.post('/:projectId/device-views', run(async (req, res) => {
    res.status(201).json(await service.create(project(req), req.user!.id, validated(createSavedDeviceViewSchema, req.body)));
  }));
  router.put('/:projectId/device-views/:id', run(async (req, res) => {
    res.json(await service.rename(project(req), req.user!.id, id(req), validated(renameSavedDeviceViewSchema, req.body)));
  }));
  router.delete('/:projectId/device-views/:id', run(async (req, res) => {
    const { expectedVersion } = validated(savedDeviceViewVersionSchema, req.query);
    await service.remove(project(req), req.user!.id, id(req), expectedVersion);
    res.status(204).end();
  }));
  return router;
}

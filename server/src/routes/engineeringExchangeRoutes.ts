import { Router, type Request, type RequestHandler, type Response } from 'express';
import type { Sequelize } from 'sequelize';
import { numericId } from '../contracts/devices';
import { exchangeFileSchema, exchangeOptionsSchema, exchangePreviewSchema } from '../contracts/engineeringExchange';
import { validated } from '../middleware/apiValidation';
import { EngineeringExchange } from '../services/EngineeringExchange';
import { ProjectRevisions } from '../services/ProjectRevisions';

const run = (action: (_req: Request, _res: Response) => Promise<void>): RequestHandler =>
  (req, res, next) => { res.set('Cache-Control', 'private, no-store'); void action(req, res).catch(next); };

export function createEngineeringExchangeRouter(database: Sequelize, storageRoot: string) {
  const router = Router(), service = new EngineeringExchange(database, new ProjectRevisions(database, storageRoot));
  const prefix = '/:projectId/engineering-exchange';
  const project = (req: Request) => validated(numericId, req.params.projectId);
  router.get(prefix, run(async (req, res) => {
    res.json(await service.options(project(req), validated(exchangeOptionsSchema, req.query)));
  }));
  router.get(prefix + '/preview', run(async (req, res) => {
    res.json(await service.preview(project(req), validated(exchangePreviewSchema, req.query)));
  }));
  router.get(prefix + '/download', run(async (req, res) => {
    const artifact = await service.export(project(req), validated(exchangeFileSchema, req.query));
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'Access-Control-Expose-Headers': 'Content-Disposition',
    });
    res.attachment(artifact.filename).type(artifact.mimeType).send(artifact.buffer);
  }));
  return router;
}

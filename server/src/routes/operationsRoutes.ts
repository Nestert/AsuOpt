import { Router } from 'express';
import type { Sequelize } from 'sequelize';
import { authenticateToken, requireAdmin } from '../middleware/auth';
import type { ServerReadiness } from '../services/ServerReadiness';
import { OperationsStatus, operationsOptions, type OperationsOptions } from '../services/OperationsStatus';

export function createOperationsRouter(database: Sequelize, readiness: Pick<ServerReadiness, 'check'>, options: OperationsOptions = operationsOptions()) {
  const router = Router(), operations = new OperationsStatus(database, readiness, options);
  router.use((_req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); }, authenticateToken, requireAdmin);
  router.get('/', async (_req, res, next) => {
    try { res.json(await operations.read()); } catch (error) { next(error); }
  });
  return router;
}

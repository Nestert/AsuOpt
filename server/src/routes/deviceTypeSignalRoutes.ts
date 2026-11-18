import { Router } from 'express';
import type { Sequelize } from 'sequelize';
import { sequelize } from '../config/database';
import { projectDeviceTypes } from '../controllers/deviceTypeSignalController';
import { authenticateToken } from '../middleware/auth';

export function createDeviceTypeSignalRouter(database: Sequelize = sequelize) {
  const router = Router();
  router.use(authenticateToken);
  router.get(['/unique-device-types', '/unique-device-types-reference'], projectDeviceTypes(database));
  router.get('/summary', projectDeviceTypes(database, true));
  return router;
}

export default createDeviceTypeSignalRouter();

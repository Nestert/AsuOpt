import { sequelize } from '../config/database';
import { projectMetadataCompatibility } from './projectMetadataCompatibility';
import { projectRemovalCompatibility } from './maintenanceRoutes';
import { projectCopyHandler, templateCreationHandler } from './projectCopyHandler';
import { guardProject } from '../middleware/projectAccess';
import { validated } from '../middleware/apiValidation';
import { numericId } from '../contracts/devices';
import { Router } from 'express';
import { ProjectController } from '../controllers/projectController';
import { authenticateToken, requireAdmin } from '../middleware/auth';
import { validateBody, validateParams, validateQuery } from '../middleware/validation';
import {
  idParamSchema,
  projectCreateBodySchema,
  projectDeleteQuerySchema,
  projectListQuerySchema,
  projectUpdateBodySchema,
} from '../validation/schemas';

const router = Router();

router.use(authenticateToken);
router.use(projectRemovalCompatibility(sequelize));
router.use(projectMetadataCompatibility(sequelize));

// Получить все проекты
router.get('/', validateQuery(projectListQuerySchema), ProjectController.getAllProjects);

// Создать новый проект
router.post('/', templateCreationHandler(sequelize), validateBody(projectCreateBodySchema), ProjectController.createProject);

// Получить проект по ID
router.get('/:id', validateParams(idParamSchema), ProjectController.getProjectById);

// Обновить проект
router.put('/:id', validateParams(idParamSchema), validateBody(projectUpdateBodySchema), ProjectController.updateProject);

// Удалить проект (архивировать или полностью удалить)
router.delete('/:id', validateParams(idParamSchema), validateQuery(projectDeleteQuerySchema), (req, res, next) => { if (req.query.force === 'true') requireAdmin(req, res, next); else next(); }, ProjectController.deleteProject);

// Экспорт проекта
router.get('/:id/export', guardProject(sequelize, req => validated(numericId, req.params.id), () => 'read'), ProjectController.exportProject);

// Копирование проекта
router.post('/:id/copy', validateParams(idParamSchema), projectCopyHandler(sequelize, undefined, true));

// Получить статистику проекта
router.get('/:id/stats', validateParams(idParamSchema), ProjectController.getProjectStats);

export default router; 

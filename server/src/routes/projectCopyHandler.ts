import path from 'path';
import { RequestHandler } from 'express';
import { QueryTypes, Sequelize } from 'sequelize';
import { ApiError } from '../errors/ApiError';
import { copyProjectSchema } from '../contracts/projects';
import { numericId } from '../contracts/devices';
import { validated } from '../middleware/apiValidation';
import { ProjectCopyService } from '../services/ProjectCopyService';
import { defaultStorageRoot } from '../storage/config';
export { defaultStorageRoot } from '../storage/config';

const services = new WeakMap<Sequelize, Map<string, ProjectCopyService>>();
export function projectCopyService(database: Sequelize, storageRoot = defaultStorageRoot) {
  let paths = services.get(database);
  if (!paths) { paths = new Map(); services.set(database, paths); }
  const root = path.resolve(storageRoot);
  let service = paths.get(root);
  if (!service) { service = new ProjectCopyService(database, root); paths.set(root, service); }
  return service;
}
export function projectCopyHandler(database: Sequelize, storageRoot = defaultStorageRoot, legacy = false, template = false): RequestHandler {
  const service = projectCopyService(database, storageRoot);
  return (req, res, next) => {
    (async () => {
      if (!req.user) throw new ApiError(401, 'UNAUTHORIZED', 'Требуется авторизация');
      const id = validated(numericId, req.params.projectId ?? req.params.id), input = validated(copyProjectSchema, req.body);
      const result = await service.copy(id, input, req.user.id, template);
      res.status(201).json(legacy ? { ...result.project, copyInfo: { devices: result.devices, documents: result.documents, versions: result.versions } } : result);
    })().catch(next);
  };
}

export function templateCreationHandler(database: Sequelize, storageRoot = defaultStorageRoot): RequestHandler {
  const service = projectCopyService(database, storageRoot);
  const schema = copyProjectSchema.extend({ templateId: numericId });
  return (req, res, next) => {
    if (req.body?.templateId === undefined) { next(); return; }
    (async () => {
      if (!req.user) throw new ApiError(401, 'UNAUTHORIZED', 'Требуется авторизация');
      const { templateId, ...input } = validated(schema, req.body);
      const result = await service.copy(templateId, input, req.user.id, true);
      res.status(201).json({ ...result.project, copyInfo: { devices: result.devices, documents: result.documents, versions: result.versions } });
    })().catch(next);
  };
}

export async function recoverProjectStorage(database: Sequelize, storageRoot = defaultStorageRoot): Promise<void> {
  const tables = await database.query("SELECT name FROM sqlite_master WHERE type='table' AND name='storage_operations'", { type: QueryTypes.SELECT });
  if (tables.length) await projectCopyService(database, storageRoot).recover();
}

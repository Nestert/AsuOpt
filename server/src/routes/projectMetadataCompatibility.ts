import { RequestHandler } from 'express';
import { QueryTypes, Sequelize } from 'sequelize';
import { z } from 'zod';
import { createProjectSchema, projectListSchema, updateProjectSchema } from '../contracts/projects';
import { numericId } from '../contracts/devices';
import { isReadMethod } from '../middleware/projectAccess';
import { validated } from '../middleware/apiValidation';
import { ProjectMetadataService } from '../services/ProjectMetadataService';
import { ProjectDeviceReader } from '../services/ProjectDeviceReader';

/** Legacy DTOs only; migrated metadata uses the same transaction/validation service. */
export function projectMetadataCompatibility(database: Sequelize): RequestHandler {
  const projects = new ProjectMetadataService(database), reader = new ProjectDeviceReader(database);
  return (req, res, next) => {
    (async () => {
      const tables = await database.query("SELECT name FROM sqlite_master WHERE type='table' AND name='schema_migrations'", { type: QueryTypes.SELECT });
      if (!tables.length || !(await database.query('SELECT version FROM schema_migrations WHERE version=8', { type: QueryTypes.SELECT })).length) { next(); return; }
      if (req.path === '/' && isReadMethod(req.method)) {
        const options = validated(projectListSchema, { ...req.query, ...(req.query.limit === undefined ? { limit: 500 } : {}), ...(typeof req.query.order === 'string' ? { order: req.query.order.toUpperCase() } : {}) });
        const result = await projects.list(options, req.user!.id);
        if (req.query.limit === undefined && req.query.offset === undefined) { res.setHeader('X-Items-Limited', String(result.total > result.items.length)); res.json(result.items); } else res.json(result); return;
      }
      if (req.path === '/' && req.method === 'POST' && req.body?.templateId === undefined) { res.status(201).json(await projects.create(validated(createProjectSchema, req.body), req.user!.id)); return; }
      const match = req.path.match(/^\/(\d+)(\/stats)?\/?$/);
      if (!match) { next(); return; }
      const id = validated(numericId, match[1]);
      if (isReadMethod(req.method)) { const result = await projects.detail(id, req.user!.id); res.json(match[2] ? { projectId: id, projectName: result.name, deviceCount: result.deviceCount, documentCount: result.documentCount, signalCounts: await reader.summary(id), lastUpdated: result.updatedAt } : result); return; }
      if (req.method === 'PUT' && !match[2]) { res.json(await projects.update(id, validated(updateProjectSchema, req.body), req.user!.id)); return; }
      if (req.method === 'DELETE' && !match[2] && req.query.force !== 'true') { const input = validated(z.object({ expectedUpdatedAt: z.string().nullable() }).strict(), req.body); await projects.update(id, { ...input, status: 'archived' }, req.user!.id); res.json({ message: 'Проект архивирован' }); return; }
      next();
    })().catch(next);
  };
}

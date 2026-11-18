import { Request, RequestHandler, Response, Router } from 'express';
import { Sequelize } from 'sequelize';
import { z } from 'zod';
import { numericId } from '../contracts/devices';
import { createRevisionSchema, revisionIdSchema, revisionListSchema } from '../contracts/revisions';
import { validated } from '../middleware/apiValidation';
import { ProjectRevisions } from '../services/ProjectRevisions';

const projectParams = z.object({ projectId: numericId });
const revisionParams = projectParams.extend({ revisionId: revisionIdSchema });
const compareQuery = z.object({ targetProjectId: numericId.optional() }).strict();
const compareParams = revisionParams.extend({ afterId: revisionIdSchema });
const fileParams = revisionParams.extend({ versionId: numericId });
const run = (action: (_req: Request, _res: Response) => Promise<void>): RequestHandler =>
  (req, res, next) => { res.set('Cache-Control', 'private, no-store'); void action(req, res).catch(next); };

/** Mounted behind authentication; all reads additionally match the project. */
export function createProjectRevisionRouter(database: Sequelize, storageRoot: string) {
  const router = Router(), revisions = new ProjectRevisions(database, storageRoot), prefix = '/:projectId/revisions';
  router.get(prefix, run(async (req, res) => {
    const { projectId } = validated(projectParams, req.params);
    res.json(await revisions.list(projectId, validated(revisionListSchema, req.query)));
  }));
  router.post(prefix, run(async (req, res) => {
    const { projectId } = validated(projectParams, req.params);
    res.status(201).json(await revisions.create(projectId, validated(createRevisionSchema, req.body), req.user!.id));
  }));
  router.get(prefix + '/related-projects', run(async (req, res) => {
    const { projectId } = validated(projectParams, req.params);
    res.json(await revisions.relatedProjects(projectId));
  }));
  router.get(prefix + '/:revisionId', run(async (req, res) => {
    const { projectId, revisionId } = validated(revisionParams, req.params);
    res.json(await revisions.detail(projectId, revisionId));
  }));
  router.get(prefix + '/:revisionId/compare/:afterId', run(async (req, res) => {
    const { projectId, revisionId, afterId } = validated(compareParams, req.params);
    const { targetProjectId } = validated(compareQuery, req.query);
    res.json(await revisions.compare(projectId, revisionId, afterId, targetProjectId));
  }));
  router.get(prefix + '/:revisionId/files/:versionId', (req, res, next) => {
    void (async () => {
      const { projectId, revisionId, versionId } = validated(fileParams, req.params);
      const { file, filename } = await revisions.download(projectId, revisionId, versionId);
      res.set({ 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });
      res.type('application/octet-stream');
      res.download(file, filename, { cacheControl: false }, error => { if (error) next(error); });
    })().catch(next);
  });
  return router;
}

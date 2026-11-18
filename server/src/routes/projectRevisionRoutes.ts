import { Request, RequestHandler, Response, Router } from 'express';
import { Sequelize } from 'sequelize';
import { z } from 'zod';
import { numericId } from '../contracts/devices';
import { createRevisionSchema, revisionIdSchema, revisionListSchema } from '../contracts/revisions';
import { releasePackageListSchema, releasePackageSchema } from '../contracts/revisionPackages';
import { projectExports } from '../services/ProjectExports';
import { RevisionPackages } from '../services/RevisionPackages';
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
  const packages = new RevisionPackages(revisions, projectExports(database));
  const packagePath = prefix + '/:revisionId/package';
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
    res.json(await revisions.relatedProjects(projectId, req.user!.id));
  }));
  router.get(prefix + '/:revisionId', run(async (req, res) => {
    const { projectId, revisionId } = validated(revisionParams, req.params);
    res.json(await revisions.detail(projectId, revisionId));
  }));
  router.get(prefix + '/:revisionId/compare/:afterId', run(async (req, res) => {
    const { projectId, revisionId, afterId } = validated(compareParams, req.params);
    const { targetProjectId } = validated(compareQuery, req.query);
    res.json(await revisions.compare(projectId, revisionId, afterId, targetProjectId, req.user!.id));
  }));
  router.get(packagePath, run(async (req, res) => {
    const { projectId, revisionId } = validated(revisionParams, req.params);
    res.json(await packages.options(projectId, revisionId, validated(releasePackageListSchema, req.query)));
  }));
  router.post(packagePath + '/preview', run(async (req, res) => {
    const { projectId, revisionId } = validated(revisionParams, req.params);
    res.json(await packages.preview(projectId, revisionId, validated(releasePackageSchema, req.body)));
  }));
  router.post(packagePath, run(async (req, res) => {
    const { projectId, revisionId } = validated(revisionParams, req.params);
    const input = validated(releasePackageSchema, req.body);
    const controller = new globalThis.AbortController();
    const abort = () => { if (!res.writableFinished) controller.abort(); };
    res.once('close', abort);
    try {
      const artifact = await packages.generate(projectId, revisionId, input, controller.signal);
      try {
        if (controller.signal.aborted) return;
        res.set({
          'X-Revision-Package-Sha256': artifact.sha256, 'X-Content-Type-Options': 'nosniff',
          'Access-Control-Expose-Headers': 'Content-Disposition, X-Revision-Package-Sha256',
        });
        res.type('application/zip');
        await new Promise<void>((resolve, reject) => res.download(artifact.file, artifact.filename, { cacheControl: false },
          error => { if (error) reject(error); else resolve(); }));
      } finally {
        await artifact.dispose();
      }
    } catch (error) {
      if (!controller.signal.aborted) throw error;
    } finally {
      res.off('close', abort);
    }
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

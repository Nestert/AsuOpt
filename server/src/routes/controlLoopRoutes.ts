import { Router, type Request, type RequestHandler, type Response } from 'express';
import type { Sequelize } from 'sequelize';
import { z } from 'zod';
import { controlLoopCreateSchema, controlLoopIdSchema, controlLoopListSchema, controlLoopReviewSchema,
  controlLoopSaveSchema, controlLoopVersionSchema } from '../contracts/controlLoops';
import { numericId } from '../contracts/devices';
import { validated } from '../middleware/apiValidation';
import { ProjectControlLoops } from '../services/ProjectControlLoops';
import { controlLoopWorkbook } from '../services/ControlLoopWorkbook';

const projectSchema = z.object({ projectId: numericId });
const loopSchema = projectSchema.extend({ loopId: controlLoopIdSchema });
const versionSchema = loopSchema.extend({ version: controlLoopVersionSchema });
const historyPage = controlLoopListSchema.omit({ q: true });
function handle(handler: (request: Request, response: Response) => Promise<void>): RequestHandler {
  return (request, response, next) => {
    response.set('Cache-Control', 'private, no-store');
    void handler(request, response).catch(next);
  };
}
export function createControlLoopRouter(database: Sequelize) {
  const router = Router(), loops = new ProjectControlLoops(database);
  const base = '/:projectId/control-loops';
  router.get(base, handle(async (req, res) => {
    const { projectId } = validated(projectSchema, req.params);
    res.json(await loops.list(projectId, req.user?.id, validated(controlLoopListSchema, req.query)));
  }));
  router.post(base, handle(async (req, res) => {
    const { projectId } = validated(projectSchema, req.params);
    res.status(201).json(await loops.create(projectId, req.user!.id, validated(controlLoopCreateSchema, req.body)));
  }));
  router.get(base + '/:loopId', handle(async (req, res) => {
    const { projectId, loopId } = validated(loopSchema, req.params);
    res.json(await loops.get(projectId, req.user?.id, loopId));
  }));
  router.get(base + '/:loopId/versions', handle(async (req, res) => {
    const { projectId, loopId } = validated(loopSchema, req.params);
    res.json(await loops.history(projectId, req.user?.id, loopId, validated(historyPage, req.query)));
  }));
  router.get(base + '/:loopId/versions/:version', handle(async (req, res) => {
    const { projectId, loopId, version } = validated(versionSchema, req.params);
    res.json(await loops.historical(projectId, req.user?.id, loopId, version));
  }));
  router.get(base + '/:loopId/versions/:version/export', handle(async (req, res) => {
    const { projectId, loopId, version } = validated(versionSchema, req.params);
    const historical = await loops.historical(projectId, req.user?.id, loopId, version);
    const buffer = await controlLoopWorkbook(historical);
    res.attachment(`loop-${loopId}-v${version}.xlsx`)
      .type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').send(buffer);
  }));
  router.post(base + '/:loopId/versions', handle(async (req, res) => {
    const { projectId, loopId } = validated(loopSchema, req.params);
    res.status(201).json(await loops.save(projectId, req.user!.id, loopId, validated(controlLoopSaveSchema, req.body)));
  }));
  router.post(base + '/:loopId/review', handle(async (req, res) => {
    const { projectId, loopId } = validated(loopSchema, req.params);
    res.status(201).json(await loops.review(projectId, req.user!.id, loopId, validated(controlLoopReviewSchema, req.body)));
  }));
  return router;
}

import { Router, type Request, type RequestHandler, type Response } from 'express';
import type { Sequelize } from 'sequelize';
import { bomFilterSchema, bomListSchema } from '../contracts/bom';
import { numericId } from '../contracts/devices';
import { validated } from '../middleware/apiValidation';
import { ProjectBom } from '../services/ProjectBom';
import { projectBomWorkbook, projectEstimateWorkbook } from '../services/ProjectBomWorkbook';
import { compareEstimatesSchema, projectEstimateSchema } from '../contracts/projectEstimate';
import { compareProjectEstimates, estimateProject } from '../services/ProjectEstimate';

const run = (action: (_req: Request, _res: Response) => Promise<void>): RequestHandler =>
  (req, res, next) => { res.set('Cache-Control', 'private, no-store'); void action(req, res).catch(next); };

/** The parent router authenticates requests. Both routes read only the path project. */
export function createProjectBomRouter(database: Sequelize) {
  const router = Router(), bom = new ProjectBom(database), prefix = '/:projectId/bom';
  router.get(prefix, run(async (req, res) => {
    res.json(await bom.list(validated(numericId, req.params.projectId), validated(bomListSchema, req.query)));
  }));
  router.get(prefix + '/export', run(async (req, res) => {
    const filter = validated(bomFilterSchema, req.query), snapshot = await bom.snapshot(validated(numericId, req.params.projectId), filter);
    const buffer = await projectBomWorkbook(snapshot, filter), code = snapshot.project.code.replace(/[^a-zA-Z0-9_-]/g, '_');
    res.attachment(`bom-${code || snapshot.project.id}.xlsx`).type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').send(buffer);
  }));
  router.post(prefix + '/estimate', run(async (req, res) => {
    const input = validated(projectEstimateSchema, req.body);
    const snapshot = await bom.snapshot(validated(numericId, req.params.projectId), { q: '' });
    res.json(estimateProject(snapshot.items, input));
  }));
  router.post(prefix + '/estimate/compare', run(async (req, res) => {
    const input = validated(compareEstimatesSchema, req.body);
    const snapshot = await bom.snapshot(validated(numericId, req.params.projectId), { q: '' });
    const before = estimateProject(snapshot.items, input.before), after = estimateProject(snapshot.items, input.after);
    res.json({ before, after, difference: compareProjectEstimates(before, after) });
  }));
  router.post(prefix + '/estimate/export', run(async (req, res) => {
    const input = validated(projectEstimateSchema, req.body);
    const snapshot = await bom.snapshot(validated(numericId, req.params.projectId), { q: '' });
    const buffer = await projectEstimateWorkbook(snapshot, estimateProject(snapshot.items, input));
    res.attachment(`estimate-${snapshot.project.id}.xlsx`).type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').send(buffer);
  }));
  return router;
}

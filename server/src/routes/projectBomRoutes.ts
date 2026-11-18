import { applyEstimatePricesSchema, createEstimateVariantSchema, estimateVariantIdSchema, estimateVariantListSchema, previewEstimatePricesSchema, updateEstimateVariantSchema } from '../contracts/estimateVariants';
import { ProjectEstimateVariants } from '../services/ProjectEstimateVariants';
import { Router, type Request, type RequestHandler, type Response } from 'express';
import type { Sequelize } from 'sequelize';
import { bomFilterSchema, bomListSchema, bomMaterialLookupSchema, type BomMaterialLookup } from '../contracts/bom';
import { numericId } from '../contracts/devices';
import { validated } from '../middleware/apiValidation';
import { ProjectBom } from '../services/ProjectBom';
import { projectBomWorkbook, projectEstimateWorkbook } from '../services/ProjectBomWorkbook';
import { compareEstimatesSchema, projectEstimateSchema } from '../contracts/projectEstimate';
import { compareProjectEstimates, estimateProject } from '../services/ProjectEstimate';

const run = (action: (_req: Request, _res: Response) => Promise<void>): RequestHandler =>
  (req, res, next) => { res.set('Cache-Control', 'private, no-store'); void action(req, res).catch(next); };

/** The parent router authenticates requests. Routes are scoped to the path project. */
export function createProjectBomRouter(database: Sequelize) {
  const router = Router(), bom = new ProjectBom(database), prefix = '/:projectId/bom';
  const variants = new ProjectEstimateVariants(database, bom);
  const project = (req: Request) => validated(numericId, req.params.projectId);
  const id = (req: Request) => validated(estimateVariantIdSchema, req.params.variantId);
  const variantPath = prefix + '/variants/:variantId';
  router.get(prefix + '/variants', run(async (req, res) => {
    res.json(await variants.list(project(req), validated(estimateVariantListSchema, req.query)));
  }));
  router.get(variantPath, run(async (req, res) => { res.json(await variants.detail(project(req), id(req))); }));
  router.post(prefix + '/variants', run(async (req, res) => {
    res.status(201).json(await variants.create(project(req), validated(createEstimateVariantSchema, req.body), req.user!.id));
  }));
  router.put(variantPath, run(async (req, res) => {
    res.json(await variants.update(project(req), id(req), validated(updateEstimateVariantSchema, req.body), req.user!.id));
  }));
  router.post(variantPath + '/prices/preview', run(async (req, res) => {
    res.json(await variants.previewPrices(project(req), id(req), validated(previewEstimatePricesSchema, req.body).csv, req.user!.id));
  }));
  router.post(variantPath + '/prices/apply', run(async (req, res) => {
    res.json(await variants.applyPrices(project(req), id(req), validated(applyEstimatePricesSchema, req.body), req.user!.id));
  }));
  router.get(prefix, run(async (req, res) => {
    res.json(await bom.list(validated(numericId, req.params.projectId), validated(bomListSchema, req.query)));
  }));
  router.post(prefix + '/materials/lookup', run(async (req, res) => {
    const { keys } = validated(bomMaterialLookupSchema, req.body), selected = new Set(keys);
    const snapshot = await bom.snapshot(project(req), { q: '' });
    const items = snapshot.items.filter(row => selected.has(row.key)).map(({ key, name, article, execution }) => ({ key, name, article, execution }));
    res.json({ items } satisfies BomMaterialLookup);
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

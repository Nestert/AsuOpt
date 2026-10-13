import { Router, type Request, type Response, type RequestHandler } from 'express';
import { Sequelize } from 'sequelize';
import { z } from 'zod';
import { numericId } from '../contracts/devices';
import * as wire from '../contracts/wiring';
import { validated } from '../middleware/apiValidation';
import { WiringReader } from '../services/WiringReader';
import { WiringWriter } from '../services/WiringWriter';
import { WiringDeletion } from '../services/WiringDeletion';
import { WiringGraph } from '../services/WiringGraph';
import { WiringExportSnapshot } from '../services/WiringExportSnapshot';
import { WiringExports } from '../services/WiringExports';
import { WiringHistory } from '../services/WiringHistory';
import { WiringIssues } from '../services/WiringIssues';
const uuid = z.string().uuid().transform(value => value.toLowerCase());
const run = (action: (req: Request, res: Response) => Promise<unknown>): RequestHandler => (req, res, next) => { action(req, res).catch(next); };
/** Mounted after authentication by the canonical project router. */
export function createWiringRouter(database: Sequelize) {
  const router = Router(), reader = new WiringReader(database), writer = new WiringWriter(database), deletion = new WiringDeletion(database), graph = new WiringGraph(database), prefix = '/:projectId/wiring';
  const project = (req: Request) => validated(numericId, req.params.projectId), id = (req: Request) => validated(uuid, req.params.id), actor = (req: Request) => req.user!.id;
  const lists = { cable: wire.cableListSchema, core: wire.cableCoreListSchema, strip: wire.terminalStripListSchema, point: wire.wiringPointListSchema, connection: wire.wireConnectionListSchema, circuit: wire.wiringCircuitListSchema };
  const exportSnapshot = new WiringExportSnapshot(database);
  const exports = new WiringExports(database);
  const history = new WiringHistory(database);
  router.get(prefix + '/history', run(async (req, res) => res.json(await history.list(project(req), validated(wire.wiringHistorySchema, req.query)))));
  const issues = new WiringIssues(database);
  router.get(prefix + '/issues', run(async (req, res) => res.json(await issues.list(project(req), validated(wire.wiringIssuesSchema, req.query)))));
  router.post(prefix + '/export/preview', run(async (req, res) => res.json(await exportSnapshot.preview(project(req), validated(wire.wiringExportSchema, req.body)))));
  router.post(prefix + '/export', run(async (req, res) => { const file = await exports.generate(project(req), validated(wire.wiringExportSchema, req.body)); res.setHeader('Cache-Control', 'private, no-store'); res.attachment(file.filename).type(file.mimeType).send(file.buffer); }));
  router.get(prefix + '/circuits/:id/graph', run(async (req, res) => { validated(z.object({}).strict(), req.query); res.json(await graph.circuit(project(req), id(req))); }));
  router.get(prefix + '/instances/:id/graph', run(async (req, res) => { validated(z.object({}).strict(), req.query); res.json(await graph.instance(project(req), id(req))); }));
  for (const [path, kind] of [['cables', 'cable'], ['cores', 'core'], ['strips', 'strip'], ['points', 'point'], ['connections', 'connection'], ['circuits', 'circuit']] as const) {
    if (kind !== 'core') router.get(prefix + '/' + path, run(async (req, res) => res.json(await reader.list(project(req), kind, validated(lists[kind], req.query)))));
    router.get(prefix + '/' + path + '/:id', run(async (req, res) => res.json(await reader.get(project(req), kind, id(req)))));
    router.post(prefix + '/' + path + '/:id/remove/preview', run(async (req, res) => res.json(await deletion.preview(project(req), kind, id(req), validated(wire.wiringDeletePreviewSchema, req.body)))));
    router.post(prefix + '/' + path + '/:id/remove/apply', run(async (req, res) => res.json(await deletion.remove(project(req), kind, id(req), validated(wire.wiringDeleteApplySchema, req.body), actor(req)))));
  }
  router.get(prefix + '/cables/:id/cores', run(async (req, res) => res.json(await reader.list(project(req), 'core', validated(wire.cableCoreListSchema, req.query), id(req)))));
  router.post(prefix + '/cables', run(async (req, res) => res.status(201).json(await writer.createCable(project(req), validated(wire.cableCreateSchema, req.body), actor(req)))));
  router.post(prefix + '/cables/:id/cores', run(async (req, res) => res.status(201).json(await writer.createCore(project(req), id(req), validated(wire.cableCoreCreateSchema, req.body), actor(req)))));
  router.post(prefix + '/strips', run(async (req, res) => res.status(201).json(await writer.createStrip(project(req), validated(wire.terminalStripCreateSchema, req.body), actor(req)))));
  router.post(prefix + '/points', run(async (req, res) => res.status(201).json(await writer.createPoint(project(req), validated(wire.wiringPointCreateSchema, req.body), actor(req)))));
  router.post(prefix + '/connections', run(async (req, res) => res.status(201).json(await writer.createConnection(project(req), validated(wire.wireConnectionCreateSchema, req.body), actor(req)))));
  router.post(prefix + '/circuits', run(async (req, res) => res.status(201).json(await writer.createCircuit(project(req), validated(wire.wiringCircuitCreateSchema, req.body), actor(req)))));
  router.put(prefix + '/cables/:id', run(async (req, res) => res.json(await writer.updateCable(project(req), id(req), validated(wire.cablePatchSchema, req.body), actor(req)))));
  router.put(prefix + '/cores/:id', run(async (req, res) => res.json(await writer.updateCore(project(req), id(req), validated(wire.cableCorePatchSchema, req.body), actor(req)))));
  router.put(prefix + '/strips/:id', run(async (req, res) => res.json(await writer.updateStrip(project(req), id(req), validated(wire.terminalStripPatchSchema, req.body), actor(req)))));
  router.put(prefix + '/points/:id', run(async (req, res) => res.json(await writer.updatePoint(project(req), id(req), validated(wire.wiringPointPatchSchema, req.body), actor(req)))));
  router.put(prefix + '/connections/:id', run(async (req, res) => res.json(await writer.updateConnection(project(req), id(req), validated(wire.wireConnectionPatchSchema, req.body), actor(req)))));
  router.put(prefix + '/circuits/:id', run(async (req, res) => res.json(await writer.updateCircuit(project(req), id(req), validated(wire.wiringCircuitPatchSchema, req.body), actor(req)))));
  return router;
}

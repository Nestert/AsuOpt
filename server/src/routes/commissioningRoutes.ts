import { Router, type Request, type Response, type RequestHandler } from 'express';
import type { Sequelize } from 'sequelize';
import { z } from 'zod';
import {
  commissioningAttemptSchema, commissioningCreateSchema, commissioningDetailsSchema, commissioningIdSchema,
  commissioningListSchema, commissioningPageSchema, commissioningVersionNumber, commissioningVersionSchema,
  commissioningSignalSearchSchema,
} from '../contracts/commissioning';
import { numericId } from '../contracts/devices';
import { validated } from '../middleware/apiValidation';
import { ProjectCommissioning } from '../services/ProjectCommissioning';
import { commissioningWorkbook } from '../services/CommissioningWorkbook';

const project = z.object({ projectId: numericId });
const sheet = project.extend({ sheetId: commissioningIdSchema });
const version = sheet.extend({ version: commissioningVersionNumber });
const caseSchema = sheet.extend({ caseId: commissioningIdSchema });
const release = project.extend({ releaseId: commissioningIdSchema });
function handle(handler: (request: Request, response: Response) => Promise<void>): RequestHandler {
  return (request, response, next) => {
    response.set('Cache-Control', 'private, no-store');
    void handler(request, response).catch(next);
  };
}

export function createCommissioningRouter(database: Sequelize, storageRoot: string) {
  const router = Router(), commissioning = new ProjectCommissioning(database, storageRoot);
  const base = '/:projectId/commissioning-sheets';
  router.get(base, handle(async (req, res) => {
    const { projectId } = validated(project, req.params);
    res.json(await commissioning.list(projectId, req.user?.id, validated(commissioningListSchema, req.query)));
  }));
  router.post(base, handle(async (req, res) => {
    const { projectId } = validated(project, req.params);
    res.status(201).json(await commissioning.create(projectId, req.user!.id, validated(commissioningCreateSchema, req.body)));
  }));
  router.get(base + '/releases/:releaseId/signals', handle(async (req, res) => {
    const { projectId, releaseId } = validated(release, req.params);
    res.json(await commissioning.listReleaseSignals(projectId, req.user?.id, releaseId, validated(commissioningSignalSearchSchema, req.query)));
  }));
  router.get(base + '/:sheetId', handle(async (req, res) => {
    const { projectId, sheetId } = validated(sheet, req.params);
    const { status } = validated(commissioningDetailsSchema, req.query);
    res.json(await commissioning.get(projectId, req.user?.id, sheetId, undefined, status));
  }));
  router.get(base + '/:sheetId/versions', handle(async (req, res) => {
    const { projectId, sheetId } = validated(sheet, req.params);
    const { limit, offset } = validated(commissioningPageSchema, req.query);
    res.json(await commissioning.versions(projectId, req.user?.id, sheetId, limit, offset));
  }));
  router.get(base + '/:sheetId/versions/:version', handle(async (req, res) => {
    const ids = validated(version, req.params);
    const { status } = validated(commissioningDetailsSchema, req.query);
    res.json(await commissioning.get(ids.projectId, req.user?.id, ids.sheetId, ids.version, status));
  }));
  router.get(base + '/:sheetId/versions/:version/export', handle(async (req, res) => {
    const { projectId, sheetId, version: number } = validated(version, req.params);
    const report = await commissioning.report(projectId, req.user?.id, sheetId, number);
    res.attachment(`commissioning-${sheetId}-v${number}.xlsx`)
      .type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').send(await commissioningWorkbook(report));
  }));
  router.post(base + '/:sheetId/versions', handle(async (req, res) => {
    const { projectId, sheetId } = validated(sheet, req.params);
    res.status(201).json(await commissioning.revise(projectId, req.user!.id, sheetId, validated(commissioningVersionSchema, req.body)));
  }));
  router.post(base + '/:sheetId/cases/:caseId/attempts', handle(async (req, res) => {
    const { projectId, sheetId, caseId } = validated(caseSchema, req.params);
    res.status(201).json(await commissioning.record(projectId, req.user!.id, sheetId, caseId, validated(commissioningAttemptSchema, req.body)));
  }));
  router.get(base + '/:sheetId/versions/:version/cases/:caseId/attempts', handle(async (req, res) => {
    const ids = validated(version.extend({ caseId: commissioningIdSchema }), req.params);
    const { limit, offset } = validated(commissioningPageSchema, req.query);
    res.json(await commissioning.attempts(ids.projectId, req.user?.id, ids.sheetId, ids.caseId, ids.version, limit, offset));
  }));
  return router;
}

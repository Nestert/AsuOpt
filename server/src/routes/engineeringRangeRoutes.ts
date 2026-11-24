import { Router, type Request, type RequestHandler, type Response } from 'express';
import type { Sequelize } from 'sequelize';
import { z } from 'zod';
import { numericId } from '../contracts/devices';
import { confirmEngineeringParameterSchema, engineeringSubjectSchema } from '../contracts/engineeringParameters';
import { engineeringRangeSubjectSchema } from '../contracts/engineeringQuantities';
import { validated } from '../middleware/apiValidation';
import { ProjectEngineeringParameters } from '../services/ProjectEngineeringParameters';

const pageSchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(25),
  offset: z.coerce.number().int().nonnegative().default(0),
});
const compareSchema = z.object({ leftKind: z.string(), leftId: z.string(), rightKind: z.string(), rightId: z.string() }).strict();
const project = (request: Request) => validated(numericId, request.params.projectId);
function handle(handler: (request: Request, response: Response)=>Promise<void>): RequestHandler {
  return (request, response, next) => {
    response.set('Cache-Control', 'private, no-store');
    void handler(request, response).catch(next);
  };
}

export function createEngineeringRangeRouter(database: Sequelize) {
  const router = Router(), parameters = new ProjectEngineeringParameters(database);
  const prefix = '/:projectId/engineering';
  router.get(prefix + '/range-preview', handle(async (req, res) => {
    res.json(await parameters.rangePreview(project(req), req.user?.id, validated(engineeringRangeSubjectSchema, req.query)));
  }));
  router.get(prefix + '/parameters', handle(async (req, res) => {
    res.json(await parameters.get(project(req), req.user?.id, validated(engineeringSubjectSchema, req.query)));
  }));
  router.post(prefix + '/parameters', handle(async (req, res) => {
    res.json(await parameters.confirm(project(req), req.user!.id, validated(engineeringSubjectSchema, req.query),
      validated(confirmEngineeringParameterSchema, req.body)));
  }));
  router.get(prefix + '/parameters/compare', handle(async (req, res) => {
    const { leftKind, leftId, rightKind, rightId } = validated(compareSchema, req.query);
    const left = validated(engineeringSubjectSchema, { kind: leftKind, id: leftId });
    const right = validated(engineeringSubjectSchema, { kind: rightKind, id: rightId });
    res.json(await parameters.compare(project(req), req.user?.id, left, right));
  }));
  router.get(prefix + '/parameters/history', handle(async (req, res) => {
    const { limit, offset, ...subject } = req.query;
    const page = validated(pageSchema, { limit, offset });
    res.json(await parameters.history(project(req), req.user?.id, validated(engineeringSubjectSchema, subject), page.limit, page.offset));
  }));
  return router;
}

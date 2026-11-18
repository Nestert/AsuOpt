import { Router, type Request, type RequestHandler, type Response } from 'express';
import type { Sequelize } from 'sequelize';
import { collaborationIdSchema, createRemarkSchema, createTaskSchema, remarkListSchema, taskListSchema, updateRemarkSchema, updateTaskSchema } from '../contracts/projectCollaboration';
import { numericId } from '../contracts/devices';
import { validated } from '../middleware/apiValidation';
import { ProjectCollaboration } from '../services/ProjectCollaboration';

const run = (action: (_req: Request, _res: Response) => Promise<void>): RequestHandler =>
  (req, res, next) => { res.set('Cache-Control', 'private, no-store'); void action(req, res).catch(next); };

export function createProjectCollaborationRouter(database: Sequelize) {
  const router = Router(), service = new ProjectCollaboration(database);
  const project = (req: Request) => validated(numericId, req.params.projectId);
  const id = (req: Request) => validated(collaborationIdSchema, req.params.id);

  router.get('/:projectId/tasks', run(async (req, res) => {
    res.json(await service.listTasks(project(req), req.user!.id, validated(taskListSchema, req.query)));
  }));
  router.post('/:projectId/tasks', run(async (req, res) => {
    res.status(201).json(await service.createTask(project(req), req.user!.id, validated(createTaskSchema, req.body)));
  }));
  router.put('/:projectId/tasks/:id', run(async (req, res) => {
    res.json(await service.updateTask(project(req), id(req), req.user!.id, validated(updateTaskSchema, req.body)));
  }));

  router.get('/:projectId/remarks', run(async (req, res) => {
    res.json(await service.listRemarks(project(req), req.user!.id, validated(remarkListSchema, req.query)));
  }));
  router.post('/:projectId/remarks', run(async (req, res) => {
    res.status(201).json(await service.createRemark(project(req), req.user!.id, validated(createRemarkSchema, req.body)));
  }));
  router.put('/:projectId/remarks/:id', run(async (req, res) => {
    res.json(await service.updateRemark(project(req), id(req), req.user!.id, validated(updateRemarkSchema, req.body)));
  }));
  return router;
}

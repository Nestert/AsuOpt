import { Router } from 'express';
import type { Sequelize } from 'sequelize';
import { numericId } from '../contracts/devices';
import { projectMemberInviteSchema, projectMemberPageSchema, projectMemberRoleSchema } from '../contracts/projectAccess';
import { validated } from '../middleware/apiValidation';
import { ProjectAccess } from '../services/ProjectAccess';

export function createProjectMemberRouter(database: Sequelize) {
  const router = Router(), access = new ProjectAccess(database);
  const prefix = '/:projectId/members';
  router.get(prefix, async (req, res, next) => {
    try {
      res.json(await access.list(validated(numericId, req.params.projectId), req.user?.id, validated(projectMemberPageSchema, req.query)));
    } catch (error) { next(error); }
  });
  router.post(prefix, async (req, res, next) => {
    try {
      const { username, role } = validated(projectMemberInviteSchema, req.body);
      res.status(201).json(await access.invite(validated(numericId, req.params.projectId), req.user?.id, username, role));
    } catch (error) { next(error); }
  });
  router.put(prefix + '/:userId', async (req, res, next) => {
    try {
      const { role } = validated(projectMemberRoleSchema, req.body);
      res.json(await access.change(validated(numericId, req.params.projectId), req.user?.id, validated(numericId, req.params.userId), role));
    } catch (error) { next(error); }
  });
  router.delete(prefix + '/:userId', async (req, res, next) => {
    try {
      await access.remove(validated(numericId, req.params.projectId), req.user?.id, validated(numericId, req.params.userId));
      res.status(204).end();
    } catch (error) { next(error); }
  });
  return router;
}

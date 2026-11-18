import { Router, type Request, type RequestHandler, type Response } from 'express';
import type { Sequelize } from 'sequelize';
import {
  accountPageSchema, adminUsersListSchema, authSessionIdSchema, changePasswordSchema, createAccountUserSchema, revokeAccountSessionsSchema,
  updateAccountPreferencesSchema, updateAccountUserSchema,
} from '../contracts/accounts';
import { numericId } from '../contracts/devices';
import { accountSession, authenticateToken, requireAdmin } from '../middleware/auth';
import { authAttemptLimiter } from '../middleware/authAttemptLimiter';
import { validated } from '../middleware/apiValidation';
import { Accounts } from '../services/Accounts';

const privateResponse: RequestHandler = (_req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); };
const run = (action: (_req: Request, _res: Response) => Promise<void>): RequestHandler =>
  (req, res, next) => { void action(req, res).catch(next); };

export function createAccountRouter(database: Sequelize) {
  const router = Router(), accounts = new Accounts(database);
  router.use(privateResponse, authenticateToken);
  router.get('/', run(async (req, res) => { res.json(await accounts.profile(accountSession(req))); }));
  router.put('/preferences', run(async (req, res) => {
    res.json(await accounts.updatePreferences(accountSession(req), validated(updateAccountPreferencesSchema, req.body)));
  }));
  router.post('/password', authAttemptLimiter, run(async (req, res) => {
    await accounts.changePassword(accountSession(req), validated(changePasswordSchema, req.body));
    res.sendStatus(204);
  }));
  router.get('/sessions', run(async (req, res) => {
    res.json(await accounts.sessions(accountSession(req), validated(accountPageSchema, req.query)));
  }));
  router.post('/sessions/revoke', run(async (req, res) => {
    res.json(await accounts.revokeMine(accountSession(req), validated(revokeAccountSessionsSchema, req.body)));
  }));
  router.delete('/sessions/:id', run(async (req, res) => {
    await accounts.revokeOne(accountSession(req), validated(authSessionIdSchema, req.params.id));
    res.sendStatus(204);
  }));
  return router;
}

export function createAdminUsersRouter(database: Sequelize) {
  const router = Router(), accounts = new Accounts(database);
  router.use(privateResponse, authenticateToken, requireAdmin);
  router.get('/', run(async (req, res) => {
    res.json(await accounts.list(accountSession(req), validated(adminUsersListSchema, req.query)));
  }));
  router.post('/', run(async (req, res) => {
    res.status(201).json(await accounts.create(accountSession(req), validated(createAccountUserSchema, req.body)));
  }));
  router.put('/:id', run(async (req, res) => {
    res.json(await accounts.update(accountSession(req), validated(numericId, req.params.id), validated(updateAccountUserSchema, req.body)));
  }));
  router.post('/:id/sessions/revoke', run(async (req, res) => {
    res.json(await accounts.revokeUser(accountSession(req), validated(numericId, req.params.id)));
  }));
  return router;
}

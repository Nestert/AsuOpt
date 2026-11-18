import { once } from 'node:events';
import { createServer } from 'node:http';
import express from 'express';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import { QueryTypes } from 'sequelize';
import { projectMembers } from '../src/migrations/025_project_members';
import { sequelize } from '../src/config/database';
import authRoutes from '../src/routes/authRoutes';
import { createAccountRouter, createAdminUsersRouter } from '../src/routes/accountRoutes';
import { attachRequestContext } from '../src/middleware/requestContext';
import { errorHandler, notFoundHandler } from '../src/middleware/errorHandler';

const password = 'synthetic-legacy-password';
const replacement = 'synthetic-replacement-password';
const account = '/api/v2/account';
const users = '/api/v2/admin/users';
const auth = '/api/auth';
function testApp() {
  const app = express();
  app.use(express.json(), attachRequestContext);
  app.use(auth, authRoutes);
  app.use(account, createAccountRouter(sequelize));
  app.use(users, createAdminUsersRouter(sequelize));
  app.use(notFoundHandler, errorHandler);
  return app;
}

const server = createServer(testApp());
const client = () => request(server);
beforeAll(async () => { server.listen(0, '127.0.0.1'); await once(server, 'listening'); });
afterAll(() => new Promise<void>((resolve, reject) => server.close(error => { if (error) reject(error); else resolve(); })));

describe('account management against server-owned sessions', () => {
  beforeEach(async () => {
    const hash = await bcrypt.hash(password, 4);
    await sequelize.query(`INSERT INTO users(id,username,email,password,role,is_active,created_at,updated_at)
      VALUES(1,'owner','owner@example.test',:hash,'admin',1,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP),
      (2,'engineer','engineer@example.test',:hash,'user',1,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP),
      (3,'other','other@example.test',:hash,'user',1,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)`, { replacements: { hash } });
    const tables = await sequelize.query("SELECT name FROM sqlite_master WHERE type='table' AND name='project_members'", { type: QueryTypes.SELECT });
    if (!tables.length) await sequelize.transaction(transaction => projectMembers.up({ database: sequelize, transaction }));
    else await sequelize.query("INSERT INTO project_members VALUES(1,1,'owner')");
  });

  it('authenticates the admin, creates users, validates passwords and revokes sessions at role or activity change', async () => {
    const api = client();
    const login = (username: string) => api.post(auth + '/login').send({ username, password }).expect(200);
    const admin = 'Bearer ' + (await login('owner')).body.token;
    const regular = 'Bearer ' + (await login('engineer')).body.token;
    await api.get(users).expect(401);
    await api.get(users).set('Authorization', regular).expect(403);
    await api.put(users + '/2').set('Authorization', regular).send({ role: 'admin', expectedUpdatedAt: null }).expect(403);
    const self = await api.get(account).set('Authorization', admin).expect(200);
    await api.put(users + '/1').set('Authorization', admin).send({ isActive: false, expectedUpdatedAt: self.body.user.updatedAt })
      .expect(409).expect(response => { expect(response.body.error.code).toBe('ACCOUNT_SELF_MANAGEMENT'); });
    const form = { username: 'технолог', email: 'technologist@example.test', password };
    await api.post(users).set('Authorization', admin).send({ ...form, password: 'Я'.repeat(37) }).expect(400);
    await api.post(users).set('Authorization', admin).send({ ...form, password: '🙂'.repeat(6) }).expect(400);
    await api.post(users).set('Authorization', admin).send({ ...form, isActive: false }).expect(400);
    const { body: created } = await api.post(users).set('Authorization', admin).send(form).expect(201).expect('Cache-Control', 'private, no-store');
    expect(created).toMatchObject({ username: 'технолог', role: 'user', isActive: true, updatedAt: expect.any(String) });
    expect(created).not.toHaveProperty('password');
    await api.post(users).set('Authorization', admin).send({ ...form, username: 'дубль', email: form.email.toUpperCase() }).expect(409);
    const createdAuth = 'Bearer ' + (await login('технолог')).body.token;
    const { body: promoted } = await api.put(users + '/' + created.id).set('Authorization', admin)
      .send({ role: 'admin', expectedUpdatedAt: created.updatedAt }).expect(200);
    expect(promoted).toMatchObject({ role: 'admin', isActive: true });
    await api.get(auth + '/me').set('Authorization', createdAuth).expect(401);
    await api.put(users + '/' + created.id).set('Authorization', admin).send({ isActive: false, expectedUpdatedAt: created.updatedAt })
      .expect(409).expect(response => { expect(response.body.error.code).toBe('ACCOUNT_STALE'); });
    const promotedAuth = 'Bearer ' + (await login('технолог')).body.token;
    await api.get(users + '?role=admin&status=active&limit=10').set('Authorization', promotedAuth).expect(200).expect(response => {
      expect(response.body.total).toBe(2);
      expect(JSON.stringify(response.body)).not.toContain('password');
    });
    const { body: off } = await api.put(users + '/' + created.id).set('Authorization', admin)
      .send({ isActive: false, expectedUpdatedAt: promoted.updatedAt }).expect(200);
    await api.get(auth + '/me').set('Authorization', promotedAuth).expect(401);
    await api.post(auth + '/login').send({ username: created.username, password }).expect(401);
    await api.put(users + '/' + created.id).set('Authorization', admin).send({ isActive: true, expectedUpdatedAt: off.updatedAt }).expect(200);
    await api.get(auth + '/me').set('Authorization', promotedAuth).expect(401);
    const reopened = 'Bearer ' + (await login('технолог')).body.token;
    await api.post(users + '/' + created.id + '/sessions/revoke').set('Authorization', admin).expect(200, { revoked: 1 });
    await api.get(auth + '/me').set('Authorization', reopened).expect(401);
  });

  it('hands off projects when the administrator disables their sole active owner', async () => {
    const api = client();
    await sequelize.query("INSERT INTO projects(id,name,code,status) VALUES(2,'Дежурная смена','SHIFT','active'),(3,'Общий','TEAM','active')");
    await sequelize.query("INSERT INTO project_members VALUES(2,2,'owner'),(2,1,'reader'),(3,2,'owner'),(3,3,'owner')");
    const admin = 'Bearer ' + (await api.post(auth + '/login').send({ username: 'owner', password }).expect(200)).body.token;
    const engineer = 'Bearer ' + (await api.post(auth + '/login').send({ username: 'engineer', password }).expect(200)).body.token;
    const current = (await api.get(account).set('Authorization', engineer).expect(200)).body.user;
    await api.put(users + '/2').set('Authorization', admin).send({ isActive: false, expectedUpdatedAt: current.updatedAt }).expect(200);
    await api.get(auth + '/me').set('Authorization', engineer).expect(401);
    const owners = await sequelize.query("SELECT project_id,user_id,role FROM project_members WHERE project_id IN (2,3) AND user_id<>2 ORDER BY project_id", { type: QueryTypes.SELECT });
    expect(owners).toEqual([{ project_id: 2, user_id: 1, role: 'owner' }, { project_id: 3, user_id: 3, role: 'owner' }]);
  });

  it('scopes personal preferences and session revocation to the account', async () => {
    const api = client();
    const login = async (username: string, name: string) => 'Bearer ' + (await api.post(auth + '/login').set('User-Agent', name)
      .send({ username, password }).expect(200)).body.token;
    const first = await login('engineer', 'Workstation'), second = await login('engineer', 'Laptop'), other = await login('other', 'Other');
    const sessions = (token: string) => api.get(account + '/sessions?limit=10&offset=0').set('Authorization', token).expect(200);
    const { body: mine } = await sessions(first);
    expect(mine).toMatchObject({ total: 2, limit: 10, offset: 0, items: expect.arrayContaining([
      expect.objectContaining({ current: true, userAgent: 'Workstation' }), expect.objectContaining({ current: false, userAgent: 'Laptop' }),
    ]) });
    expect(JSON.stringify(mine)).not.toContain(first.slice(7));
    const foreign = (await sessions(other)).body.items[0].id;
    await api.delete(account + '/sessions/' + foreign).set('Authorization', first).expect(404);
    const own = mine.items.find((item: { current: boolean }) => !item.current);
    await api.delete(account + '/sessions/' + own.id).set('Authorization', first).expect(204);
    await api.get(auth + '/me').set('Authorization', second).expect(401);
    const third = await login('engineer', 'Tablet');
    await api.post(account + '/sessions/revoke').set('Authorization', first).send({ scope: 'others' }).expect(200, { revoked: 1 });
    await api.get(auth + '/me').set('Authorization', third).expect(401);
    await api.get(auth + '/me').set('Authorization', other).expect(200);

    const defaults = { startSection: 'devices', devicePageSize: 50, updatedAt: null };
    expect((await api.get(account).set('Authorization', first).expect(200)).body.preferences).toEqual(defaults);
    const update = { startSection: 'jobs', devicePageSize: 200, expectedUpdatedAt: null };
    await api.put(account + '/preferences').set('Authorization', first).send({ ...update, userId: 3 }).expect(400);
    const preferences = (await api.put(account + '/preferences').set('Authorization', first).send(update).expect(200)).body;
    expect(preferences).toEqual({ startSection: 'jobs', devicePageSize: 200, updatedAt: expect.any(String) });
    await api.put(account + '/preferences').set('Authorization', first).send(update).expect(409);
    expect((await api.get(account).set('Authorization', other).expect(200)).body.preferences).toEqual(defaults);
    expect((await api.get(account).set('Authorization', first).expect(200)).body.preferences).toEqual(preferences);
    await api.post(account + '/sessions/revoke').set('Authorization', first).send({ scope: 'all' }).expect(200, { revoked: 1 });
    await api.get(auth + '/me').set('Authorization', first).expect(401);
  });

  it('changes the password only after confirmation of the current password and revokes every session', async () => {
    const api = client();
    const login = (credential: string) => api.post(auth + '/login').send({ username: 'engineer', password: credential });
    const first = 'Bearer ' + (await login(password).expect(200)).body.token;
    const second = 'Bearer ' + (await login(password).expect(200)).body.token;
    const change = (currentPassword: string, newPassword: string) => api.post(account + '/password').set('Authorization', first).send({ currentPassword, newPassword });
    await change('wrong password', replacement).expect(400).expect(response => {
      expect(response.body.error).toMatchObject({ code: 'ACCOUNT_PASSWORD_WRONG', fieldErrors: { currentPassword: expect.any(Array) } });
    });
    await change(password, 'Ж'.repeat(37)).expect(400);
    await api.get(auth + '/me').set('Authorization', second).expect(200);
    await change(password, replacement).expect(204);
    for (const token of [first, second]) await api.get(auth + '/me').set('Authorization', token).expect(401);
    await login(password).expect(400);
    await login(replacement).expect(200);
    const [{ password: stored }] = await sequelize.query<{ password: string }>('SELECT password FROM users WHERE id=2', { type: QueryTypes.SELECT });
    expect(stored).not.toBe(replacement);
    expect(await bcrypt.compare(replacement, stored)).toBe(true);
    expect(await sequelize.query('PRAGMA foreign_key_check', { type: QueryTypes.SELECT })).toEqual([]);
  });
});

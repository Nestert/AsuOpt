import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs/promises';
import express from 'express';
import request from 'supertest';
import { QueryTypes, Sequelize } from 'sequelize';
import { createProjectV2Router } from '../src/routes/projectV2Routes';
import { projectMetadataCompatibility } from '../src/routes/projectMetadataCompatibility';
import { authenticateToken } from '../src/middleware/auth';
import { errorHandler, notFoundHandler } from '../src/middleware/errorHandler';
import { runVersionedMigrations } from '../src/migrations/runner';
import { engineeringFixture } from './fixtures/engineering';
import { createCanonicalCompatibility } from '../src/routes/canonicalCompatibility';
import { createExportCompatibility } from '../src/routes/exportCompatibility';
import { documentCompatibility } from '../src/routes/documentV2Routes';
import { createImportCompatibility } from '../src/routes/importCompatibility';
import { createDeviceTypeSignalRouter } from '../src/routes/deviceTypeSignalRoutes';
import { createMaintenanceRouter } from '../src/routes/maintenanceRoutes';
import { createSignalV2Router } from '../src/routes/signalV2Routes';

jest.mock('../src/middleware/auth', () => ({
  ...jest.requireActual('../src/middleware/auth'),
  authenticateToken: (req: express.Request, res: express.Response, next: express.NextFunction) => {
    const id = Number(req.get('Authorization'));
    if (!id) { res.sendStatus(401); return; }
    req.user = { id, username: 'fixture', email: 'fixture@example.test', role: id === 1 || id === 4 ? 'admin' : 'user' };
    next();
  },
}));

describe('project participants and independent copies', () => {
  let db: Sequelize, root: string, app: express.Application;
  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'asuopt-project-access-'));
    db = await engineeringFixture(path.join(root, 'data.sqlite'), 24);
    await db.query('DELETE FROM users');
    await db.query(`INSERT INTO users VALUES
      (1,'recovery','recovery@test','synthetic','admin',1,'original','original'),
      (2,'engineer','engineer@test','synthetic','user',1,'original','original'),
      (3,'reader','reader@test','synthetic','user',1,'original','original'),
      (4,'other-admin','other-admin@test','synthetic','admin',1,'original','original'),
      (5,'disabled','disabled@test','synthetic','user',0,'original','original')`);
    await db.query('UPDATE projects SET created_by=CASE id WHEN 1 THEN 2 ELSE 5 END');
    const uploads = path.join(root, 'uploads');
    await fs.mkdir(path.join(uploads, 'documents/5'), { recursive: true });
    await fs.writeFile(path.join(uploads, 'documents/5/v1.pdf'), 'version one');
    await fs.writeFile(path.join(uploads, 'documents/5/v2.pdf'), 'version two');
    app = express();
    app.use(express.json());
    app.use('/projects', createProjectV2Router(db, uploads));
    app.use('/legacy', authenticateToken, projectMetadataCompatibility(db));
    app.use('/devices', authenticateToken, createCanonicalCompatibility(db, 'references'));
    app.use('/documents', authenticateToken, documentCompatibility(db, uploads));
    app.use('/exports', authenticateToken, createExportCompatibility(db));
    app.use('/imports', authenticateToken, createImportCompatibility(db));
    app.use('/signals', createSignalV2Router(db));
    app.use('/types', createDeviceTypeSignalRouter(db));
    app.use('/maintenance', createMaintenanceRouter(db, uploads));
    app.use(notFoundHandler, errorHandler);
  });
  afterEach(async () => { await db.close(); await fs.rm(root, { recursive: true, force: true }); });

  const get = (url: string, id: number) => request(app).get(url).set('Authorization', String(id));
  const post = (url: string, id: number, body: object) => request(app).post(url).set('Authorization', String(id)).send(body);
  const put = (url: string, id: number, body: object) => request(app).put(url).set('Authorization', String(id)).send(body);
  const remove = (url: string, id: number) => request(app).delete(url).set('Authorization', String(id));
  const invite = (actor: number, username: string, role: string) => post('/projects/1/members', actor, { username, role });
  const rows = (sql: string) => db.query(sql, { type: QueryTypes.SELECT });

  it('assigns the active original creator or an active recovery administrator, without modifying historical authorship', async () => {
    expect(await runVersionedMigrations(db)).toEqual([25, 26, 27, 28, 29, 30]);
    expect(await rows('SELECT project_id,user_id,role FROM project_members ORDER BY project_id')).toEqual([
      { project_id: 1, user_id: 2, role: 'owner' }, { project_id: 2, user_id: 1, role: 'owner' },
    ]);
    expect(await rows('SELECT id,created_by FROM projects ORDER BY id')).toEqual([{ id: 1, created_by: 2 }, { id: 2, created_by: 5 }]);
    expect(await runVersionedMigrations(db)).toEqual([]);
    expect(await rows('PRAGMA foreign_key_check')).toEqual([]);
  });

  it('rolls back the migration if no active creator or administrator can own a project', async () => {
    await db.query("UPDATE users SET is_active=0 WHERE role='admin'");
    await expect(runVersionedMigrations(db)).rejects.toMatchObject({ issues: [{ code: 'PROJECT_OWNER_REQUIRED', rows: [{ id: 2 }] }] });
    expect(await rows("SELECT name FROM sqlite_master WHERE name='project_members'")).toEqual([]);
  });

  it('filters project lists and hides project data and copy from uninvited users and administrators', async () => {
    await runVersionedMigrations(db);
    expect((await get('/projects?limit=1', 2).expect(200)).body).toMatchObject({ total: 1, items: [{ id: 1, role: 'owner' }] });
    expect((await get('/legacy', 2).expect(200)).body.map((row: { id: number }) => row.id)).toEqual([1]);
    expect((await get('/projects', 4).expect(200)).body).toMatchObject({ total: 0, items: [] });
    for (const url of ['/projects/1', '/projects/1/devices', '/projects/1/jobs', '/projects/1/documents/5/versions/7/download', '/legacy/1/stats']) {
      await get(url, 4).expect(404);
    }
    await post('/projects/1/exports', 4, { kind: 'devices', format: 'xlsx', scope: { mode: 'all' } }).expect(404);
    await post('/projects/1/copy', 4, { name: 'Foreign', code: 'FOREIGN' }).expect(404);
  });

  it('allows reader exports and file downloads while rejecting writes and promotions', async () => {
    await runVersionedMigrations(db);
    await invite(2, 'reader', 'reader').expect(201);
    await get('/projects/1/devices', 3).expect(200);
    await get('/projects/1/documents/5/versions/7/download', 3).expect(200);
    await post('/projects/1/exports/preview', 3, { kind: 'devices', format: 'xlsx', scope: { mode: 'all' } }).expect(200);
    await post('/projects/1/devices', 3, { device: { posDesignation: 'R', deviceType: 'Type' } }).expect(403);
    await post('/projects/1/copy', 3, { name: 'Read-only copy', code: 'READER' }).expect(403);
    await put('/projects/1/members/3', 3, { role: 'owner' }).expect(403);
    await put('/legacy/1', 3, { expectedUpdatedAt: 'original', name: 'Unauthorized' }).expect(403);
    await remove('/projects/1/members/3', 2).expect(204);
    await get('/projects/1/documents/5/versions/7/download', 3).expect(404);
  });

  it('enforces the same scope for legacy device writes, files, exports, imports and global signal totals', async () => {
    await runVersionedMigrations(db);
    await invite(2, 'reader', 'reader').expect(201);
    await get('/devices?projectId=1', 3).expect(200);
    await post('/devices?projectId=1', 3, { posDesignation: 'R', deviceType: 'Type' }).expect(403);
    await get('/devices?projectId=1', 4).expect(404);
    await get('/documents/5/versions/7/download?projectId=1', 4).expect(404);
    await get('/documents/5/versions/7/download?projectId=1', 3).expect(200);
    await get('/exports/excel?projectId=1', 4).expect(404);
    await get('/exports/excel?projectId=1', 3).expect(200);
    await get('/types/summary', 3).expect(400);
    await get('/types/summary?projectId=1', 4).expect(404);
    expect((await get('/types/summary?projectId=1', 3).expect(200)).body.summary).toMatchObject({ totalAI: 3, totalDI: 2, totalDevices: 1 });
    await post('/maintenance/preview', 4, { action: 'project_devices', projectId: 1 }).expect(404);
    await post('/imports/analyze?projectId=1', 3, {}).expect(403);
    expect((await get('/signals/11', 3).expect(200)).body.totalCount).toBe(3);
    expect((await get('/signals/11', 4).expect(200)).body.totalCount).toBe(0);
    expect((await get('/signals?sort=totalCount', 4).expect(200)).body.items.every((row: { totalCount: number }) => row.totalCount === 0)).toBe(true);
  });

  it('hides copy relationships and cross-project revision comparisons unless both projects are visible', async () => {
    await runVersionedMigrations(db);
    const sourceRevision = (await post('/projects/1/revisions', 2, { name: 'Original issue', comment: '', versionIds: [], requestKey: '7bf5bf36-2656-4109-8a46-1218b8913856' }).expect(201)).body.id;
    await invite(2, 'reader', 'editor').expect(201);
    const copy = (await post('/projects/1/copy', 3, { name: 'Copy', code: 'COPY' }).expect(201)).body.projectId;
    const targetRevision = (await post('/projects/' + copy + '/revisions', 3, { name: 'Copied issue', comment: '', versionIds: [], requestKey: '8ba673f1-99aa-4556-be8b-337e3cb8ef9d' }).expect(201)).body.id;
    const comparison = '/projects/1/revisions/' + sourceRevision + '/compare/' + targetRevision + '?targetProjectId=' + copy;
    await get('/projects/1/revisions/related-projects', 2).expect(200, []);
    await get(comparison, 2).expect(404);
    await get(comparison, 3).expect(200);
  });

  it('creates only one owner for a new project or copy, with same-transaction ownership and no carried memberships', async () => {
    await runVersionedMigrations(db);
    await invite(2, 'reader', 'editor').expect(201);
    await invite(3, 'other-admin', 'owner').expect(403);
    await put('/projects/1', 3, { expectedUpdatedAt: 'original', name: 'Editor metadata' }).expect(403);
    const created = (await post('/projects', 3, { name: 'New', code: 'NEW' }).expect(201)).body.id;
    const copied = (await post('/projects/1/copy', 3, { name: 'Copy', code: 'COPY' }).expect(201)).body.projectId;
    expect((await get('/projects/' + created, 3).expect(200)).body.role).toBe('owner');
    expect((await get('/projects/' + copied + '/members', 3).expect(200)).body.items).toEqual([expect.objectContaining({ userId: 3, role: 'owner' })]);
    await get('/projects/' + copied, 2).expect(404);
    await remove('/projects/1/members/2', 2).expect(409);
    await put('/projects/1/members/2', 2, { role: 'reader' }).expect(409);
    await invite(2, 'disabled', 'owner').expect(404);
    await put('/projects/1', 2, { expectedUpdatedAt: 'original', status: 'archived' }).expect(200);
    await get('/projects/1/members', 3).expect(200);
    await invite(2, 'recovery', 'reader').expect(409);
  });
});

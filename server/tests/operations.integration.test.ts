import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import request from 'supertest';
import { Sequelize } from 'sequelize';
import { createOperationsRouter } from '../src/routes/operationsRoutes';

jest.mock('../src/middleware/auth', () => ({
  ...jest.requireActual('../src/middleware/auth'),
  authenticateToken: (req: express.Request, res: express.Response, next: express.NextFunction) => {
    const role = req.get('Actor');
    if (role !== 'admin' && role !== 'user') { res.sendStatus(401); return; }
    req.user = { id: 1, username: 'local', email: 'fixture@test', role };
    next();
  },
}));

const clock = () => new Date('2026-11-24T12:00:00.000Z');
const old = '2026-11-22T00:00:00.000Z';
const recent = '2026-11-24T10:00:00.000Z';
const id = 'e'.repeat(64);

it('restricts the dashboard and reports failed checks, queue totals and distinct backup/recovery ages', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'asuopt-operations-'));
  const file = path.join(directory, 'evidence.json');
  const db = new Sequelize({ dialect: 'sqlite', storage: ':memory:', logging: false });
  try {
    await db.query('CREATE TABLE background_jobs(state TEXT NOT NULL, payload TEXT NOT NULL)');
    await db.query("INSERT INTO background_jobs VALUES ('queued','private-data'), ('failed','private-data'), ('queued','private-data')");
    await fs.writeFile(file, JSON.stringify({
      kind: 'asuopt-backup-status', formatVersion: 1, generatedAt: recent,
      snapshot: { status: 'verified', id, createdAt: old, checkedAt: recent, files: 4 },
      restore: { status: 'verified', snapshotId: id, restoredAt: recent, checkedAt: recent, files: 3 },
    }));
    const app = express();
    app.use('/operations', createOperationsRouter(db, {
      check: async () => ({ status: 'not_ready', checkedAt: recent,
        checks: [{ name: 'pdf_worker', code: 'PDF_WORKER_UNAVAILABLE', ready: false, details: { privatePath: directory } }] }),
    }, { reportPath: file, backupMaxAgeHours: 24, restoreMaxAgeHours: 720, now: clock }));
    const api = request(app);
    await api.get('/operations').expect(401);
    await api.get('/operations').set('Actor', 'user').expect(403);
    const query = () => api.get('/operations').set('Actor', 'admin').expect(200).expect('Cache-Control', 'private, no-store');
    const status = await query();
    expect(status.body).toMatchObject({
      readiness: { status: 'not_ready', checks: [{ name: 'pdf_worker', ready: false }] },
      jobs: { status: 'available', counts: { queued: 2, failed: 1, running: 0 } },
      backup: { status: 'available', generatedAt: recent,
        snapshot: { status: 'stale', createdAt: old }, restore: { status: 'fresh', restoredAt: recent, matchesLatest: true } },
    });
    expect(status.text).not.toContain(directory);
    expect(status.text).not.toContain('private-data');
    expect(status.text).not.toContain(id);
    await fs.writeFile(file, 'corrupt');
    expect((await query()).body.backup.status).toBe('unreadable');
    await fs.unlink(file);
    expect((await query()).body.backup.status).toBe('missing');
    await db.query('DROP TABLE background_jobs');
    expect((await query()).body.jobs.status).toBe('unavailable');
  } finally {
    await db.close();
    await fs.rm(directory, { recursive: true, force: true });
  }
});

import express from 'express';
import request from 'supertest';
import { createProjectV2Router } from '../src/routes/projectV2Routes';
import { attachRequestContext } from '../src/middleware/requestContext';
import { errorHandler } from '../src/middleware/errorHandler';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { createHash, randomUUID } from 'crypto';
import { QueryTypes, Sequelize } from 'sequelize';
import { engineeringFixture } from './fixtures/engineering';
import { DocumentStorage } from '../src/services/DocumentStorage';
import { ProjectRevisions } from '../src/services/ProjectRevisions';
import { runVersionedMigrations } from '../src/migrations/runner';

jest.mock('../src/middleware/auth', () => ({
  authenticateToken: (req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (req.headers.authorization !== 'Bearer engineer') { res.sendStatus(401); return; }
    req.user = { id: 1, role: 'user', username: 'Инженер', email: 'engineer@test' }; next();
  },
}));

const hash = (data: string) => createHash('sha256').update(data).digest('hex');
describe('project revisions store immutable engineering data and independent file bytes', () => {
  let directory: string, uploads: string, database: Sequelize;
  const rows = (sql: string) => database.query(sql, { type: QueryTypes.SELECT });
  const input = (name = 'Выдача 01') => ({ name, comment: 'На проверку', requestKey: randomUUID() });
  const service = () => new ProjectRevisions(database, uploads);
  beforeEach(async () => {
    directory = await fs.mkdtemp(path.join(os.tmpdir(), 'asuopt-revisions-'));
    uploads = path.join(directory, 'uploads');
    await fs.mkdir(path.join(uploads, 'documents/5'), { recursive: true });
    await fs.writeFile(path.join(uploads, 'documents/5/v1.pdf'), 'existing 1');
    await fs.writeFile(path.join(uploads, 'documents/5/v2.pdf'), 'existing 2');
    database = await engineeringFixture(path.join(directory, 'db.sqlite'));
    await database.query('CREATE TABLE users(id INTEGER PRIMARY KEY,username TEXT NOT NULL)');
    await database.query("INSERT INTO users(id,username) VALUES(1,'Инженер'),(2,'Другой')");
  });
  afterEach(async () => { await database.close(); await fs.rm(directory, { recursive: true, force: true }); });
  test('releases retain engineering data and a verified exact file version after live edit and deletion', async () => {
    const revisions = service(), documents = new DocumentStorage(database, uploads);
    const document = await documents.create(1, { name: 'Схема', description: null, changeComment: '' }, { originalname: 'v01.txt', mimetype: 'text/plain', buffer: Buffer.from('version 1') }, 1);
    const latest = await documents.addVersion(1, document.document.id, { changeComment: '', expectedUpdatedAt: document.document.updatedAt, compareWithPrevious: false }, { originalname: 'v02.txt', mimetype: 'text/plain', buffer: Buffer.from('version 2') }, 1);
    const request = { ...input(), versionIds: [document.version.id] };
    const first = await revisions.create(1, request, 1);
    expect(first).toMatchObject({ projectId: 1, number: 1, author: { id: 1, name: 'Инженер' }, comment: 'На проверку', files: [{ id: document.version.id, versionNumber: 1, sha256: hash('version 1') }] });
    expect(await revisions.create(1, request, 1)).toEqual(first);
    await expect(revisions.create(1, { ...request, name: 'Другой запрос' }, 1)).rejects.toMatchObject({ code: 'REVISION_REQUEST_CONFLICT' });
    const before = await revisions.snapshot(1, first.id);
    expect(before.devices.find((row: { device: { id: number } }) => row.device.id === 101)).toBeDefined();
    await database.query("UPDATE device_references SET posDesignation='001-НОВОЕ' WHERE id=101");
    const second = await revisions.create(1, input('Выдача 02'), 1);
    expect(second.files).toMatchObject([{ id: 9, versionNumber: 2 }, { id: latest.version.id, versionNumber: 2 }]);
    expect(await revisions.snapshot(1, first.id)).toEqual(before);
    expect(await revisions.compare(1, first.id, second.id)).toMatchObject({ devices: [{ deviceId: 101, kind: 'renamed', afterDesignation: '001-НОВОЕ' }] });
    await documents.remove(1, latest.document.id, latest.document.updatedAt);
    const file = await revisions.download(1, first.id, document.version.id);
    expect(await fs.readFile(file.file, 'utf8')).toBe('version 1');
    await expect(revisions.download(2, first.id, document.version.id)).rejects.toMatchObject({ code: 'REVISION_NOT_FOUND' });
    await fs.writeFile(file.file, 'version !');
    await expect(revisions.download(1, first.id, document.version.id)).rejects.toMatchObject({ code: 'REVISION_FILE_CHANGED' });
    expect(await rows('PRAGMA foreign_key_check')).toEqual([]);
  });
  test('authenticated HTTP routes scope all reads and validation to the project', async () => {
    const app = express();
    app.use(express.json(), attachRequestContext);
    app.use('/api/v2/projects', createProjectV2Router(database, uploads), errorHandler);
    const url = '/api/v2/projects/1/revisions', auth = 'Bearer engineer';
    const api = request(app);
    await api.get(url).expect(401);
    await api.post(url).set('Authorization', auth).send({ ...input(), projectId: 2 }).expect(400);
    const released = await api.post(url).set('Authorization', auth).send(input()).expect(201);
    const id: string = released.body.id;
    await api.get(`${url}?limit=1&offset=0`).set('Authorization', auth).expect(200).expect(res => {
      expect(res.body).toMatchObject({ items: [{ id, fileCount: 1 }], total: 1, limit: 1, offset: 0 });
    });
    await api.get(`${url}/${id}`).set('Authorization', auth).expect(200).expect(res => {
      expect(res.body).toMatchObject({ files: [{ id: 9, sha256: hash('existing 2') }] });
      expect(JSON.stringify(res.body)).not.toContain('storage_path');
    });
    await api.get(`${url}/${id}/files/9`).set('Authorization', auth).expect('Cache-Control', 'private, no-store').expect(200).expect(res => {
      expect(res.body).toEqual(Buffer.from('existing 2'));
    });
    await api.get(`/api/v2/projects/2/revisions/${id}/files/9`).set('Authorization', auth).expect(404);
    const empty = await api.post(url).set('Authorization', auth).send({ ...input('Без документов'), versionIds: [] }).expect(201);
    await api.get(`${url}/${id}/compare/${empty.body.id}`).set('Authorization', auth).expect(200).expect(res => {
      expect(res.body).toMatchObject({ beforeId: id, afterId: empty.body.id, devices: [] });
    });
  });
  test('all or nothing with a missing source; abandoned folders are removed; archived receipts still replay', async () => {
    const revisions = service(), documents = new DocumentStorage(database, uploads);
    const create = (name: string) => documents.create(1, { name, description: null, changeComment: '' }, { originalname: 'v.txt', mimetype: 'text/plain', buffer: Buffer.from(name) }, 1);
    const good = await create('Первый'), broken = await create('Второй');
    const source = await documents.download(1, broken.document.id, broken.version.id);
    await fs.unlink(source.file);
    const request = input();
    await expect(revisions.create(1, request, 1)).rejects.toMatchObject({ code: 'DOCUMENT_FILE_MISSING' });
    expect(await rows('SELECT id FROM project_revisions')).toEqual([]);
    expect(await fs.readdir(path.join(uploads, 'revision-files'))).toEqual([]);
    const orphan = path.join(uploads, 'revision-files', randomUUID());
    await fs.mkdir(orphan);
    await revisions.recover();
    await expect(fs.stat(orphan)).rejects.toMatchObject({ code: 'ENOENT' });
    const scoped = { ...request, versionIds: [good.version.id] };
    const revision = await revisions.create(1, scoped, 1);
    await database.query("UPDATE projects SET status='archived' WHERE id=1");
    expect(await revisions.create(1, scoped, 1)).toEqual(revision);
    await expect(revisions.create(1, input('Новый'), 1)).rejects.toMatchObject({ code: 'PROJECT_ARCHIVED' });
    await expect(database.query("UPDATE project_revisions SET name='Mutable'")).rejects.toThrow();
    await expect(database.query('INSERT OR REPLACE INTO project_revisions SELECT * FROM project_revisions')).rejects.toThrow();
    await expect(database.query('DELETE FROM projects WHERE id=1')).rejects.toThrow();
    await revisions.recover();
    expect(await fs.readFile((await revisions.download(1, revision.id, good.version.id)).file, 'utf8')).toBe('Первый');
    await expect(database.query("UPDATE project_revision_files SET filename='Mutable'")).rejects.toThrow();
    expect(await runVersionedMigrations(database)).toEqual([]);
  });
});

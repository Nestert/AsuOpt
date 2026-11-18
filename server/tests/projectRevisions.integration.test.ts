import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import type { Response as AgentResponse } from 'superagent';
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
import { ProjectCopyService } from '../src/services/ProjectCopyService';
import { ProjectDeviceWriter } from '../src/services/ProjectDeviceWriter';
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
  test('issues scoped reports and retained files from one release, with verifiable checksums after live changes', async () => {
    const revisions = service();
    await database.query("UPDATE device_references SET posDesignation='0001-СТАРЫЙ' WHERE id=101");
    const issued = await revisions.create(1, input('Выдача проекта'), 1);
    const root = `/api/v2/projects/1/revisions/${issued.id}/package`, auth = 'Bearer engineer';
    const app = express();
    app.use(express.json(), attachRequestContext);
    app.use('/api/v2/projects', createProjectV2Router(database, uploads), errorHandler);
    const api = request(app);
    const body = { template: 'engineering-v1', scope: { mode: 'selected', deviceIds: [101] } };
    await api.get(root).expect(401);
    await api.get(root + '?q=0001&limit=1').set('Authorization', auth).expect(200).expect(res => {
      expect(res.body).toMatchObject({ devices: { total: 1, limit: 1, items: [{ id: 101, designation: '0001-СТАРЫЙ' }] },
        templates: [{ id: 'engineering-v1', version: 1 }, { id: 'procurement-v1', version: 1 }] });
    });
    await api.post(root + '/preview').set('Authorization', auth).send(body).expect(200).expect(res => {
      expect(res.body).toMatchObject({ devices: 1, assignments: expect.any(Number), files: [{ id: 9 }], template: { id: 'engineering-v1' } });
    });
    await api.post(root.replace('/projects/1/', '/projects/2/')).set('Authorization', auth).send(body).expect(404);
    await api.post(root + '/preview').set('Authorization', auth).send({ ...body, scope: { mode: 'selected', deviceIds: [999999] } }).expect(404);
    await api.post(root + '/preview').set('Authorization', auth).send({ ...body, documentVersionIds: [8] }).expect(404);
    await api.post(root + '/preview').set('Authorization', auth).send({ ...body, template: 'engineering-v999' }).expect(400);
    const binary = (res: AgentResponse, done: (error: Error | null, body?: Buffer) => void) => {
      const parts: Buffer[] = [];
      res.on('data', (part: Buffer) => parts.push(part));
      res.on('end', () => done(null, Buffer.concat(parts)));
      res.on('error', done);
    };
    const download = () => api.post(root).set('Authorization', auth).send(body).buffer(true).parse(binary)
      .expect(200).expect('Content-Type', /application\/zip/).expect('Cache-Control', 'private, no-store');
    const check = async (response: AgentResponse) => {
      const digest = (buffer: Buffer) => createHash('sha256').update(buffer).digest('hex');
      expect(response.headers['x-revision-package-sha256']).toBe(digest(response.body));
      const zip = await JSZip.loadAsync(response.body, { checkCRC32: true });
      const manifest = JSON.parse(await zip.file('manifest.json')!.async('string'));
      expect(manifest).toMatchObject({ formatVersion: 1, revision: { id: issued.id, number: 1, snapshotSha256: issued.snapshotSha256 },
        scope: { mode: 'selected', deviceIds: [101] }, template: { id: 'engineering-v1', version: 1 } });
      expect(manifest.files).toHaveLength(4);
      for (const entry of manifest.files) {
        const file = await zip.file(entry.path)!.async('nodebuffer');
        expect(file.length).toBe(entry.bytes);
        expect(digest(file)).toBe(entry.sha256);
      }
      const registry = new ExcelJS.Workbook();
      await registry.xlsx.load(await zip.file('reports/device-register.xlsx')!.async('nodebuffer') as unknown as Parameters<typeof registry.xlsx.load>[0]);
      const io = new ExcelJS.Workbook();
      await io.xlsx.load(await zip.file('reports/io-list.xlsx')!.async('nodebuffer') as unknown as Parameters<typeof io.xlsx.load>[0]);
      expect(registry.getWorksheet('Устройства')!.rowCount).toBe(2);
      expect(registry.getWorksheet('Устройства')!.getSheetValues().flat()).toContain('0001-СТАРЫЙ');
      expect(registry.getWorksheet('Область экспорта')!.getSheetValues().flat()).toContain(issued.snapshotSha256);
      expect(io.getWorksheet('Назначения сигналов')!.rowCount).toBe(manifest.assignments + 1);
      const word = await JSZip.loadAsync(await zip.file('reports/questionnaires.docx')!.async('nodebuffer'));
      const doc = await word.file('word/document.xml')!.async('string');
      expect(doc).toContain('0001-СТАРЫЙ');
      expect(doc).toContain(issued.snapshotSha256);
      const retained = manifest.files.find((item: { kind: string }) => item.kind === 'document');
      expect(retained).toMatchObject({ versionId: 9, sha256: hash('existing 2') });
      expect(await zip.file(retained.path)!.async('string')).toBe('existing 2');
      return { registry: registry.getWorksheet('Устройства')!.getSheetValues(), io: io.getWorksheet('Назначения сигналов')!.getSheetValues(), doc };
    };
    const first = await check(await download());
    await database.query("UPDATE device_references SET posDesignation='ИЗМЕНЁННЫЙ' WHERE id=101");
    await database.query("UPDATE projects SET status='archived', name='Новое имя' WHERE id=1");
    await fs.unlink(path.join(uploads, 'documents/5/v2.pdf'));
    const second = await check(await download());
    expect(second).toEqual(first);
    const retained = await revisions.download(1, issued.id, 9);
    await fs.writeFile(retained.file, 'changed!!!');
    await api.post(root).set('Authorization', auth).send(body).expect(409).expect(res => {
      expect(res.body.error.code).toBe('REVISION_FILE_CHANGED');
      expect(res.headers['x-revision-package-sha256']).toBeUndefined();
    });
  });
  test('compares copies by recorded origin through multiple generations and rejects unrelated IDs', async () => {
    const revisions = service(), copies = new ProjectCopyService(database, uploads), devices = new ProjectDeviceWriter(database);
    const parent = await devices.create(1, { device: { posDesignation: 'ЩУ-01', deviceType: 'Шкаф', dataCategory: 'unknown' } }, { actorId: 1 });
    const child = await devices.create(1, { device: { posDesignation: 'ЩУ-01-PLC', deviceType: 'ПЛК', dataCategory: 'unknown', parentDeviceReferenceId: parent.device.id } }, { actorId: 1 });
    const nominal = await revisions.create(1, { ...input('Исходный'), versionIds: [] }, 1);
    const copy = await copies.copy(1, { name: 'Копия', code: 'COPY' }, 1);
    const first = await revisions.create(copy.projectId, { ...input('Первая копия'), versionIds: [] }, 1);
    const secondCopy = await copies.copy(copy.projectId, { name: 'Копия копии', code: 'COPY2' }, 1);
    const app = express(); app.use(express.json(), attachRequestContext);
    app.use('/api/v2/projects', createProjectV2Router(database, uploads), errorHandler);
    const api = request(app), auth = 'Bearer engineer', prefix = '/api/v2/projects/1/revisions';
    const endpoint = (target: string, targetProjectId: number) => `${prefix}/${nominal.id}/compare/${target}?targetProjectId=${targetProjectId}`;

    await api.get(prefix + '/related-projects').set('Authorization', auth).expect(200).expect(res => {
      expect(res.body).toEqual([{ id: copy.projectId, name: 'Копия', code: 'COPY' }, { id: secondCopy.projectId, name: 'Копия копии', code: 'COPY2' }]);
    });
    await api.get(endpoint(first.id, copy.projectId)).set('Authorization', auth).expect(200).expect(res => {
      expect(res.body).toMatchObject({ beforeId: nominal.id, afterId: first.id, match: 'copyOrigin', devices: [] });
    });

    const data = await revisions.list(secondCopy.projectId, { limit: 25, offset: 0 });
    expect(data.total).toBe(0);
    const [counterpart] = await database.query<{id: number}>("SELECT id FROM device_references WHERE project_id=:id AND posDesignation='ЩУ-01-PLC'", { replacements: { id: secondCopy.projectId }, type: QueryTypes.SELECT });
    expect(counterpart.id).not.toBe(child.device.id);
    await database.query("UPDATE device_references SET posDesignation='ЩУ-01-PLC-А',description='Монтаж' WHERE id=:id", { replacements: { id: counterpart.id } });
    await devices.remove(1, child.device.id, child.device.updatedAt, { actorId: 1 });
    const changed = await revisions.create(secondCopy.projectId, { ...input('В монтаж'), versionIds: [] }, 1);
    await api.get(endpoint(changed.id, secondCopy.projectId)).set('Authorization', auth).expect(200).expect(res => {
      expect(res.body.devices).toEqual([expect.objectContaining({
        kind: 'renamed', beforeDeviceId: child.device.id, afterDeviceId: counterpart.id,
        beforeDesignation: 'ЩУ-01-PLC', afterDesignation: 'ЩУ-01-PLC-А',
      })]);
    });

    const unrelated = await revisions.create(2, { ...input('Чужой проект'), versionIds: [] }, 1);
    await api.get(endpoint(unrelated.id, 2)).set('Authorization', auth).expect(409).expect(res => {
      expect(res.body.error.code).toBe('REVISION_ORIGIN_UNKNOWN');
    });
    await api.get(endpoint(first.id, secondCopy.projectId)).set('Authorization', auth).expect(404);
    await api.get(endpoint(first.id, copy.projectId)).expect(401);
  });

  test('reserves historical device IDs even when a pre-022 database used reusable rowids', async () => {
    const oldFile = path.join(directory, 'pre-022.sqlite');
    const legacy = await engineeringFixture(oldFile, 21, false);
    try {
      await legacy.query('CREATE TABLE users(id INTEGER PRIMARY KEY,username TEXT)');
      await legacy.query("INSERT INTO users VALUES(1,'Инженер')");
      const oldWriter = new ProjectDeviceWriter(legacy), releases = new ProjectRevisions(legacy, uploads);
      const body = { device: { posDesignation: 'Повтор', deviceType: 'Датчик', dataCategory: 'unknown' as const } };
      const original = await oldWriter.create(1, body, { actorId: 1 });
      const first = await releases.create(1, { ...input(), versionIds: [] }, 1);
      await oldWriter.remove(1, original.device.id, original.device.updatedAt, { actorId: 1 });
      expect(await runVersionedMigrations(legacy)).toContain(22);
      const replacement = await oldWriter.create(1, body, { actorId: 1 });
      expect(replacement.device.id).toBeGreaterThan(original.device.id);
      const second = await releases.create(1, { ...input(), versionIds: [] }, 1);
      expect((await releases.compare(1, first.id, second.id)).devices.map(row => row.kind)).toEqual(['removed', 'added']);
    } finally { await legacy.close(); }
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

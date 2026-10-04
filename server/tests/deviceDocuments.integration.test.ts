import fs from 'fs';
import os from 'os';
import path from 'path';
import { QueryTypes, Sequelize } from 'sequelize';
import { engineeringFixture } from './fixtures/engineering';
import { DeviceDocuments } from '../src/services/DeviceDocuments';
import { ProjectCopyService } from '../src/services/ProjectCopyService';
import { ProjectDeviceWriter } from '../src/services/ProjectDeviceWriter';
import { DocumentStorage } from '../src/services/DocumentStorage';

describe('device document links, immutable version references and independent copies', () => {
  let directory: string, root: string, database: Sequelize, links: DeviceDocuments, storage: DocumentStorage;
  const link = { documentId: 5, versionId: null, role: 'passport' as const, page: 2 };
  beforeEach(async () => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'asuopt-links-')); root = path.join(directory, 'uploads');
    database = await engineeringFixture(path.join(directory, 'fixture.sqlite')); links = new DeviceDocuments(database); storage = new DocumentStorage(database, root);
    fs.mkdirSync(path.join(root, 'documents/5'), { recursive: true }); fs.writeFileSync(path.join(root, 'documents/5/v1.pdf'), '%PDF-1.4\nold version'); fs.writeFileSync(path.join(root, 'documents/5/v2.pdf'), '%PDF-1.4\nlatest version');
  });
  afterEach(async () => { await database.close(); fs.rmSync(directory, { recursive: true }); });
  it('pins an explicit version, resolves latest at read time and makes a repeated link create idempotent', async () => {
    const id = await links.add(1, 101, link, 1); expect(await links.add(1, 101, link, 1)).toEqual(id);
    await links.add(1, 101, { ...link, versionId: 7 }, 1);
    expect((await links.list(1, 101)).items.map(row => row.resolvedVersionId)).toEqual([7, 9]);
    const newVersion = await storage.addVersion(1, 5, { expectedUpdatedAt: 'original', changeComment: 'Третья', compareWithPrevious: false }, { originalname: 'new.pdf', mimetype: 'application/pdf', buffer: Buffer.from('%PDF-1.4\nnew') }, 1);
    expect((await links.list(1, 101)).items.map(row => row.resolvedVersionId)).toEqual([7, newVersion.version.id]);
    expect((await links.devices(1, 5)).total).toBe(2);
    expect((await storage.detail(1, 5)).deviceLinkCount).toBe(2);
  });
  it('rejects foreign devices/documents/versions, blocks archive writes and retains paginated reads', async () => {
    await expect(links.add(2, 101, link, 1)).rejects.toMatchObject({ code: 'DEVICE_NOT_FOUND' });
    await expect(links.add(1, 101, { ...link, documentId: 6 }, 1)).rejects.toMatchObject({ code: 'DOCUMENT_NOT_FOUND' });
    await expect(links.add(1, 101, { ...link, versionId: 999 }, 1)).rejects.toMatchObject({ code: 'VERSION_NOT_FOUND' });
    const created = await links.add(1, 101, link, 1); await links.add(1, 101, { ...link, role: 'drawing' }, 1);
    expect(await links.list(1, 101, 1, 1)).toMatchObject({ total: 2, limit: 1, offset: 1, items: [expect.objectContaining({ id: created.id })] });
    await database.query("UPDATE projects SET status='archived' WHERE id=1");
    await expect(links.remove(1, 101, created.id)).rejects.toMatchObject({ code: 'PROJECT_ARCHIVED' });
    await expect(links.add(1, 101, { ...link, role: 'other' }, 1)).rejects.toMatchObject({ code: 'PROJECT_ARCHIVED' });
    expect((await links.list(1, 101)).total).toBe(2);
  });
  it('enforces version ownership in SQLite and project scope before removing a link', async () => {
    const foreign = await new ProjectDeviceWriter(database).create(2, { device: { posDesignation: '0001', deviceType: 'Клапан', dataCategory: 'zra' } });
    await expect(database.query(`INSERT INTO device_document_links(project_id,device_id,document_id,version_id,role,created_at,updated_at) VALUES(2,${foreign.device.id},6,7,'passport','now','now')`)).rejects.toThrow();
    const created = await links.add(1, 101, link, 1);
    await expect(links.remove(2, foreign.device.id, created.id)).rejects.toMatchObject({ code: 'DOCUMENT_LINK_NOT_FOUND' });
    expect((await links.list(1, 101)).total).toBe(1);
  });
  it('remaps devices, documents and pinned versions and keeps all copied files independent', async () => {
    await links.add(1, 101, link, 1); await links.add(1, 101, { ...link, versionId: 7, role: 'drawing' }, 1);
    const copy = await new ProjectCopyService(database, root).copy(1, { name: 'Копия', code: 'COPY' }, 1);
    const [device] = await database.query<{ id: number }>('SELECT id FROM device_references WHERE project_id=:id', { replacements: { id: copy.projectId }, type: QueryTypes.SELECT });
    const copied = await links.list(copy.projectId, device.id);
    expect(copied.total).toBe(2); expect(copied.items.every(row => row.deviceId !== 101 && row.documentId !== 5 && row.resolvedVersionId !== 7 && row.resolvedVersionId !== 9)).toBe(true);
    const pinned = copied.items.find(row => row.versionId !== null)!;
    const file = await new DocumentStorage(database, root).download(copy.projectId, pinned.documentId, pinned.resolvedVersionId!);
    expect(fs.readFileSync(file.file, 'utf8')).toBe('%PDF-1.4\nold version');
    fs.writeFileSync(path.join(root, 'documents/5/v1.pdf'), 'changed original');
    expect(fs.readFileSync(file.file, 'utf8')).toBe('%PDF-1.4\nold version');
    expect(await database.query('PRAGMA foreign_key_check', { type: QueryTypes.SELECT })).toEqual([]);
  });
  it('removes dependent links before deleting pinned document versions and preserves unrelated project data', async () => {
    await links.add(1, 101, { ...link, versionId: 7 }, 1);
    await storage.remove(1, 5, 'original');
    expect((await links.list(1, 101)).total).toBe(0);
    const [document] = await database.query<{ id: number }>('SELECT id FROM documents WHERE id=6', { type: QueryTypes.SELECT }); expect(document.id).toBe(6);
    expect(await database.query('PRAGMA foreign_key_check', { type: QueryTypes.SELECT })).toEqual([]);
  });
});

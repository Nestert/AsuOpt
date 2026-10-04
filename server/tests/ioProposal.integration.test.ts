import fs from 'fs';
import os from 'os';
import path from 'path';
import { randomUUID } from 'crypto';
import express from 'express';
import request from 'supertest';
import { QueryTypes, Sequelize } from 'sequelize';
import { engineeringFixture } from './fixtures/engineering';
import { IoPlacementStructure } from '../src/services/IoPlacementStructure';
import { IoPlacementChannels } from '../src/services/IoPlacementChannels';
import { IoPlacementProposals } from '../src/services/IoPlacementProposals';
import { SignalInstances } from '../src/services/SignalInstances';
import { createProjectV2Router } from '../src/routes/projectV2Routes';
import { errorHandler } from '../src/middleware/errorHandler';
import { channelListSchema, type ModuleDefinition } from '../src/contracts/ioPlacement';
import type { IoProposalInput } from '../src/contracts/ioProposal';
import type { SignalInstanceDto } from '../src/contracts/signalInstances';
jest.mock('../src/middleware/auth', () => ({ authenticateToken: (req: express.Request, res: express.Response, next: express.NextFunction) => { if (req.headers.authorization === 'Bearer engineer') { req.user = { id: 1, role: 'user', username: 'engineer', email: 'engineer@test' }; next(); } else res.status(401).end(); } }));
const definition = (channels: ModuleDefinition['channels']): ModuleDefinition => ({ name: 'Synthetic explicit module', manufacturer: null, article: '0001', family: 'F', occupiedSlots: 1, source: 'Synthetic test only', channels });
const AI = (label: string): ModuleDefinition['channels'][number] => ({ label, modes: [{ key: 'AI', ioType: 'AI', interfaces: { kind: 'one_of', values: ['4–20 мА'] } }] });
const shared = (label: string): ModuleDefinition['channels'][number] => ({ label, modes: [...AI(label).modes, { key: 'DI', ioType: 'DI', interfaces: { kind: 'unrestricted' } }] });
describe('atomic explicit-controller proposal API', () => {
  let dir: string, database: Sequelize, structure: IoPlacementStructure, channels: IoPlacementChannels, proposals: IoPlacementProposals, signals: SignalInstances;
  const select = (sql: string, replacements: Record<string, unknown> = {}) => database.query(sql, { type: QueryTypes.SELECT, replacements });
  beforeEach(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asuopt-proposal-')); database = await engineeringFixture(path.join(dir, 'test.sqlite'));
    structure = new IoPlacementStructure(database); channels = new IoPlacementChannels(database); proposals = new IoPlacementProposals(database); signals = new SignalInstances(database);
    await database.query('UPDATE device_signals SET count=8 WHERE deviceReferenceId=101');
  });
  afterEach(async () => { await database.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const hardware = async (content: ModuleDefinition['channels'] = [shared('00'), AI('01')], projectId = 1, name = '001') => {
    const cabinet = await structure.createCabinet(projectId, { name, location: null, description: null }, 1);
    const controller = await structure.createController(projectId, { name: 'ПЛК ' + name, cabinetId: cabinet.id, model: null, description: null }, 1);
    const station = await structure.createStation(projectId, { name: 'Станция ' + name, cabinetId: cabinet.id, controllerId: controller.id, model: null, slots: [{ label: '00', acceptedFamilies: ['F'] }] }, 1);
    const slot = (await structure.slots(projectId, station.id)).items[0], catalog = await structure.createDefinition(projectId, { ...definition(content), name: 'Synthetic explicit module ' + name }, 1), input = { definitionVersionId: catalog.version.id, slotIds: [slot.id], name: 'Модуль ' + name }, preview = await structure.previewInstall(projectId, input);
    const module = await structure.install(projectId, { ...input, previewToken: preview.previewToken, requestKey: randomUUID() }, 1);
    return { controller, module, rows: (await channels.list(projectId, channelListSchema.parse({ controllerId: controller.id }))).items };
  };
  const instance = async (ioType: 'AI' | 'DI' = 'AI', nature: SignalInstanceDto['nature'] = 'physical', deviceId = 101, projectId = 1) => {
    const input = { deviceId, signalId: ioType === 'AI' ? 11 : 12, count: 1, nature }, preview = await signals.preview(projectId, input), result = await signals.detail(projectId, { ...input, previewToken: preview.previewToken, requestKey: randomUUID() }, 1);
    let row = await signals.get(projectId, result.instanceIds[0]); row = await signals.update(projectId, row.id, { expectedUpdatedAt: row.updatedAt, changes: { name: '000_' + row.id, electricalInterface: '4–20 мА', plc: 'UNRELATED_TEXT' } }, 1);
    return signals.review(projectId, row.id, { expectedUpdatedAt: row.updatedAt, action: 'checked' }, 1);
  };
  const input = (controllerId: string, instanceIds: string[], allowPartial = false): IoProposalInput => ({ controllerId, instanceIds, allowPartial });
  const body = async (selection: IoProposalInput) => ({ ...selection, previewToken: (await proposals.preview(1, selection)).previewToken, requestKey: randomUUID() });
  const snapshot = async () => ({ assignments: await select('SELECT * FROM io_assignments ORDER BY id'), instances: await select('SELECT * FROM signal_instances ORDER BY id'), devices: await select('SELECT * FROM device_references ORDER BY id'), counts: await select('SELECT * FROM device_signals ORDER BY id'), ioAudit: await select('SELECT * FROM io_audit_events ORDER BY id'), deviceAudit: await select('SELECT * FROM device_audit_events ORDER BY id'), receipts: await select('SELECT * FROM engineering_operation_results ORDER BY request_key') });
  it('maximizes placement, retains counts and records one device audit plus connection audits in a single operation', async () => {
    const h = await hardware(), ai = await instance(), di = await instance('DI'), before = await snapshot(), selection = input(h.controller.id, [di.id, ai.id]), preview = await proposals.preview(1, selection);
    expect(preview).toMatchObject({ proposed: 2, preserved: 0, unplaced: 0, allowed: true, reserve: { required: null, before: { canMeetAll: null } } });
    expect(preview.rows.find(row => row.instance.id === di.id)?.proposed?.channelLabel).toBe('00');
    expect(preview.rows.find(row => row.instance.id === ai.id)?.proposed?.channelLabel).toBe('01');
    const applied = await proposals.apply(1, { ...selection, previewToken: preview.previewToken, requestKey: randomUUID() }, 1), after = await snapshot();
    expect(applied.assignments).toHaveLength(2); expect(applied.assignments.every(row => row.address === null && !row.pinned && row.createdBy === 1 && row.controllerId === h.controller.id)).toBe(true);
    expect(after.counts).toEqual(before.counts);
    expect(after.deviceAudit).toHaveLength(before.deviceAudit.length + 1); expect(after.ioAudit).toHaveLength(before.ioAudit.length + 2);
    expect(after.deviceAudit.at(-1)).toMatchObject({ operation_id: applied.operationId, action: 'ioProposal' });
    expect((await signals.get(1, ai.id))).toMatchObject({ review: 'unchecked', reviewedBy: null, reviewedAt: null });
    expect(Date.parse((await signals.get(1, ai.id)).updatedAt)).toBeGreaterThan(Date.parse(ai.updatedAt));
    expect(await select('PRAGMA foreign_key_check')).toEqual([]);
  });
  it('protects reserve and requires explicit permission for a partial result', async () => {
    const h = await hardware(), ai = await instance(), di = await instance('DI');
    await structure.setReserve(1, h.controller.id, { expectedUpdatedAt: h.controller.updatedAt, requiredReserve: { AI: 1, AO: 0, DI: 0, DO: 0 } }, 1);
    const selection = input(h.controller.id, [ai.id, di.id]), preview = await proposals.preview(1, selection);
    expect(preview).toMatchObject({ proposed: 1, unplaced: 1, allowed: false, reserve: { after: { canMeetAll: true } } });
    await expect(proposals.apply(1, { ...selection, previewToken: preview.previewToken, requestKey: randomUUID() }, 1)).rejects.toMatchObject({ code: 'IO_PROPOSAL_BLOCKED' });
    expect(await select('SELECT * FROM io_assignments')).toEqual([]);
    const partial = input(h.controller.id, [ai.id, di.id], true), applied = await proposals.apply(1, await body(partial), 1);
    expect(applied).toMatchObject({ unplaced: 1, preserved: 0 }); expect(applied.assignments).toHaveLength(1);
    const remaining = await proposals.preview(1, input(h.controller.id, [ai.id, di.id], true));
    expect(remaining).toMatchObject({ proposed: 0, preserved: 1, unplaced: 1, allowed: false, reserve: { after: { canMeetAll: true } } });
  });
  it('preserves pinned and unpinned manual connections in another controller and repeat-safe receipts', async () => {
    const source = await hardware([AI('00'), AI('01')]), target = await hardware([AI('00')], 1, '002'), old = [await instance(), await instance()], fresh = await instance();
    for (const [index, i] of old.entries()) { const assignmentInput = { instanceId: i.id, channelId: source.rows[index].id, modeKey: 'AI', address: '000' + index, pinned: index === 0 }, plan = await channels.preview(1, assignmentInput); await channels.assign(1, { ...assignmentInput, previewToken: plan.previewToken, requestKey: randomUUID() }, 1); const updated = await signals.get(1, i.id); await signals.review(1, i.id, { expectedUpdatedAt: updated.updatedAt, action: 'checked' }, 1); }
    const before = await snapshot(), selection = input(target.controller.id, [...old.map(row => row.id), fresh.id]), plan = await proposals.preview(1, selection);
    expect(plan).toMatchObject({ proposed: 1, preserved: 2, allowed: true });
    expect(plan.rows.filter(row => row.status === 'preserved').every(row => row.previous?.controllerId === source.controller.id && row.proposed === null)).toBe(true);
    const applyBody = { ...selection, previewToken: plan.previewToken, requestKey: randomUUID() }, applied = await proposals.apply(1, applyBody, 1), after = await snapshot();
    expect(after.assignments.filter(row => before.assignments.some(prior => (prior as {id:string}).id === (row as {id:string}).id))).toEqual(before.assignments);
    for (const i of old) expect(await signals.get(1, i.id)).toMatchObject({ review: 'checked' });
    expect(await proposals.apply(1, applyBody, 1)).toEqual(applied); expect(await snapshot()).toEqual(after);
    await expect(proposals.apply(1, applyBody, 2)).rejects.toMatchObject({ code: 'ENGINEERING_REQUEST_KEY_REUSED' });
    await expect(proposals.apply(1, { ...applyBody, allowPartial: true }, 1)).rejects.toMatchObject({ code: 'ENGINEERING_REQUEST_KEY_REUSED' });
  });
  it.each(['signal', 'reserve', 'occupation'] as const)('rejects stale %s without any proposal write', async change => {
    const h = await hardware(), i = await instance(), selection = input(h.controller.id, [i.id]), applyBody = await body(selection);
    if (change === 'signal') await signals.update(1, i.id, { expectedUpdatedAt: i.updatedAt, changes: { purpose: 'Changed after preview' } }, 1);
    if (change === 'reserve') await structure.setReserve(1, h.controller.id, { expectedUpdatedAt: h.controller.updatedAt, requiredReserve: { AI: 1, AO: 0, DI: 0, DO: 0 } }, 1);
    if (change === 'occupation') { const other = await instance(), value = { instanceId: other.id, channelId: h.rows[0].id, modeKey: 'AI', address: '00001', pinned: true }, plan = await channels.preview(1, value); await channels.assign(1, { ...value, previewToken: plan.previewToken, requestKey: randomUUID() }, 1); }
    const before = await snapshot(); await expect(proposals.apply(1, applyBody, 1)).rejects.toMatchObject({ code: 'IO_PREVIEW_STALE' }); expect(await snapshot()).toEqual(before);
  });
  it('rolls back earlier device writes, connections, review metadata, audit and receipt when a later audit fails', async () => {
    const h = await hardware(); await database.query("INSERT INTO device_references(id,posDesignation,deviceType,project_id,dataCategory) VALUES(102,'0002','Датчик',1,'unknown')");
    await database.query("INSERT INTO device_signals(deviceReferenceId,signalId,count,project_id,source) VALUES(102,11,1,1,'manual')");
    const first = await instance(), second = await instance('AI', 'physical', 102), applyBody = await body(input(h.controller.id, [first.id, second.id]));
    await database.query("CREATE TRIGGER fail_second_proposal_audit BEFORE INSERT ON io_audit_events WHEN NEW.action='proposal-assign' AND (SELECT COUNT(*) FROM io_assignments)=2 BEGIN SELECT RAISE(ABORT,'synthetic later failure'); END");
    const before = await snapshot(); await expect(proposals.apply(1, applyBody, 1)).rejects.toThrow(); expect(await snapshot()).toEqual(before);
    await database.query('DROP TRIGGER fail_second_proposal_audit'); expect((await proposals.apply(1, applyBody, 1)).assignments).toHaveLength(2);
  });
  it('reads beyond the first free-channel page and blocks impossible reserve even with partial permission', async () => {
    const h = await hardware(Array.from({ length: 101 }, (_, index) => index === 100 ? AI('100') : { label: String(index).padStart(3, '0'), modes: [{ key: 'AI', ioType: 'AI', interfaces: { kind: 'unknown' } }] })), i = await instance();
    const selection = input(h.controller.id, [i.id]); expect((await proposals.preview(1, selection)).rows[0].proposed?.channelLabel).toBe('100');
    await structure.setReserve(1, h.controller.id, { expectedUpdatedAt: h.controller.updatedAt, requiredReserve: { AI: 1000000, AO: 0, DI: 0, DO: 0 } }, 1);
    const partial = input(h.controller.id, [i.id], true), plan = await proposals.preview(1, partial);
    expect(plan).toMatchObject({ allowed: false, proposed: 0, reserve: { before: { canMeetAll: false } } });
    await expect(proposals.apply(1, { ...partial, previewToken: plan.previewToken, requestKey: randomUUID() }, 1)).rejects.toMatchObject({ code: 'IO_PROPOSAL_BLOCKED' });
  });
  it('serializes competing file-SQLite proposals so the loser observes a stale plan', async () => {
    const h = await hardware([AI('00')]), instances = [await instance(), await instance()], bodies = await Promise.all(instances.map(row => body(input(h.controller.id, [row.id]))));
    const results = await Promise.allSettled(bodies.map(value => proposals.apply(1, value, 1)));
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.find(result => result.status === 'rejected')).toMatchObject({ reason: { code: 'IO_PREVIEW_STALE' } });
    expect(await select('SELECT * FROM io_assignments')).toHaveLength(1); expect(await select('PRAGMA foreign_key_check')).toEqual([]);
  });
  it('authenticates routes, rejects invented fields/foreign identities and protects archive on the server', async () => {
    const h = await hardware(), foreign = await hardware([AI('00')], 2), i = await instance(), app = express(); app.use(express.json()); app.use('/api/v2/projects', createProjectV2Router(database, dir)); app.use(errorHandler);
    const base = '/api/v2/projects/1/io/proposals', selection = input(h.controller.id, [i.id]), authenticated = (url: string, value: object) => request(app).post(url).set('Authorization', 'Bearer engineer').send(value);
    await request(app).post(base + '/preview').send(selection).expect(401);
    await authenticated(base + '/preview', { ...selection, actorId: 2 }).expect(400);
    await authenticated(base + '/preview', { ...selection, controllerId: foreign.controller.id }).expect(404);
    await authenticated(base + '/preview', { ...selection, instanceIds: [randomUUID()] }).expect(404);
    await request(app).post('/api/v2/projects/2/io/proposals/preview').set('Authorization', 'Bearer engineer').send(input(foreign.controller.id, [i.id])).expect(404);
    const preview = await authenticated(base + '/preview', selection).expect(200), applyBody = { ...selection, previewToken: preview.body.previewToken, requestKey: randomUUID() };
    await authenticated(base + '/apply', { ...applyBody, address: 'inferred' }).expect(400);
    await database.query("UPDATE projects SET status='archived' WHERE id=1"); const before = await snapshot(); await authenticated(base + '/apply', applyBody).expect(409); expect(await snapshot()).toEqual(before);
    await authenticated(base + '/preview', selection).expect(200);
    await expect(proposals.apply(1, applyBody, 0)).rejects.toMatchObject({ code: 'ACTOR_REQUIRED' });
  });
});

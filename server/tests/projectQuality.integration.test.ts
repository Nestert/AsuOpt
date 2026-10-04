import fs from 'fs';
import os from 'os';
import path from 'path';
import express from 'express';
import request from 'supertest';
import ExcelJS from 'exceljs';
import { QueryTypes, Sequelize } from 'sequelize';
import { engineeringFixture } from './fixtures/engineering';
import { ProjectQuality } from '../src/services/ProjectQuality';
import { ProjectDeviceWriter } from '../src/services/ProjectDeviceWriter';
import { createQualityRouter } from '../src/routes/qualityRoutes';
import { errorHandler } from '../src/middleware/errorHandler';
import { QualityRule } from '../src/contracts/quality';

describe('project quality rules, evidence and explicit exclusions', () => {
  let database: Sequelize, directory: string, quality: ProjectQuality, writer: ProjectDeviceWriter, app: express.Application;
  beforeEach(async () => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'asuopt-quality-'));
    database = await engineeringFixture(path.join(directory, 'fixture.sqlite'));
    quality = new ProjectQuality(database); writer = new ProjectDeviceWriter(database);
    app = express(); app.use(express.json());
    app.use((req, _res, next) => { req.user = { id: 1, username: 'engineer', email: 'engineer@example.test', role: 'user' }; next(); });
    app.use('/projects', createQualityRouter(database)); app.use(errorHandler);
  });
  afterEach(async () => { await database.close(); fs.rmSync(directory, { recursive: true }); });
  const rule = (field = 'kip.manufacturer'): QualityRule => ({ id: 'required', name: 'Проверить производителя', severity: 'error', enabled: true, categories: ['kip'], deviceTypes: ['Датчик'], kind: 'required_field', field });

  it('uses canonical counts, checks only the selected categories/types, and accepts an empty system', async () => {
    const other = await writer.create(2, { device: { posDesignation: '0001', deviceType: 'Датчик', dataCategory: 'kip' }, kip: {} });
    await writer.create(1, { device: { posDesignation: 'VALVE', deviceType: 'Клапан', dataCategory: 'zra' }, zra: {} });
    await quality.savePolicy(1, [rule()], null, 1);
    const report = await quality.fullReport(1);
    expect(report).toMatchObject({ devices: 2, checkedDevices: 1, errors: 1, warnings: 0, devicesWithIssues: 1 });
    expect(report.issues.map(issue => issue.deviceId)).toEqual([101]);
    expect(report.issues.every(issue => !issue.message.includes('систем'))).toBe(true);
    const defaults = await quality.fullReport(2);
    expect(defaults.issues).toEqual([expect.objectContaining({ deviceId: other.device.id, ruleId: 'signals-present' })]);
  });
  it('keeps intentional exclusions with reasons and removes resolved issues on the next check', async () => {
    await quality.savePolicy(1, [rule()], null, 1);
    await quality.exclude(1, 101, 'required', 'Производитель определяется после тендера', 1);
    expect(await quality.fullReport(1)).toMatchObject({ errors: 0, exclusions: 1, issues: [expect.objectContaining({ excluded: true, exclusionReason: 'Производитель определяется после тендера' })] });
    await writer.update(1, 101, { expectedUpdatedAt: null, device: {}, kip: { manufacturer: 'Завод' }, clearPreviousParameters: false });
    expect(await quality.fullReport(1)).toMatchObject({ errors: 0, exclusions: 0, total: 0 });
    await quality.exclude(1, 101, 'required', null, 1);
    expect(await database.query('SELECT * FROM project_quality_exclusions', { type: QueryTypes.SELECT })).toEqual([]);
  });
  it('rejects foreign devices, missing rules, empty reasons and stale policy updates', async () => {
    await expect(quality.exclude(2, 101, 'signals-present', 'Foreign', 1)).rejects.toMatchObject({ code: 'DEVICE_NOT_FOUND' });
    await expect(quality.exclude(1, 101, 'missing', 'Unknown', 1)).rejects.toMatchObject({ code: 'QUALITY_RULE_NOT_FOUND' });
    await request(app).put('/projects/1/quality/devices/101/exclusions').send({ ruleId: 'signals-present', reason: ' ' }).expect(400);
    const saved = await quality.savePolicy(1, [rule()], null, 1);
    await expect(quality.savePolicy(1, [], null, 1)).rejects.toMatchObject({ code: 'QUALITY_POLICY_CHANGED' });
    expect(await quality.policy(1)).toEqual(saved);
    await request(app).put('/projects/1/quality/policy').send({ rules: [rule(), rule()], expectedUpdatedAt: saved.updatedAt }).expect(400);
  });
  it('reads archives without writes and blocks changes, exclusions and saved runs', async () => {
    await database.query("UPDATE projects SET status='archived' WHERE id=1");
    await request(app).get('/projects/1/quality').expect(200);
    expect(await database.query('SELECT * FROM project_quality_runs', { type: QueryTypes.SELECT })).toEqual([]);
    await request(app).put('/projects/1/quality/policy').send({ rules: [], expectedUpdatedAt: null }).expect(409);
    await request(app).put('/projects/1/quality/devices/101/exclusions').send({ ruleId: 'signals-present', reason: 'Intentional' }).expect(409);
    await request(app).post('/projects/1/quality/runs').send({}).expect(409);
  });
  it('stores the original evidence, detects changes and scopes saved results to the project', async () => {
    await quality.savePolicy(1, [rule()], null, 1);
    const saved = await quality.saveRun(1, 1);
    expect((await request(app).get(`/projects/1/quality/runs/${saved.id}`).expect(200)).body.stale).toBe(false);
    await writer.update(1, 101, { expectedUpdatedAt: null, device: { description: 'Изменено' }, clearPreviousParameters: false });
    const read = (await request(app).get(`/projects/1/quality/runs/${saved.id}`).expect(200)).body;
    expect(read).toMatchObject({ stale: true, report: { fingerprint: saved.report.fingerprint, errors: 1 } });
    await request(app).get(`/projects/2/quality/runs/${saved.id}`).expect(404);
  });
  it('exports text designations, reasons and the data fingerprint in a readable XLSX', async () => {
    await quality.savePolicy(1, [rule()], null, 1);
    await quality.exclude(1, 101, 'required', 'Согласовано', 1);
    const response = await request(app).get('/projects/1/quality/export').buffer(true).parse((res, callback) => {
      const chunks: Buffer[] = []; res.on('data', chunk => chunks.push(Buffer.from(chunk))); res.on('end', () => callback(null, Buffer.concat(chunks)));
    }).expect(200);
    const workbook = new ExcelJS.Workbook(); await workbook.xlsx.load(response.body);
    expect(workbook.getWorksheet('Проверки')!.getRow(2).values).toEqual([undefined, '0001', 'Проверить производителя', 'Ошибка', 'Не заполнено: КИП · Производитель', 'Да', 'Согласовано']);
    expect(workbook.getWorksheet('Область проверки')!.getRow(3).getCell(2).value).toMatch(/^[a-f0-9]{64}$/);
  });
});

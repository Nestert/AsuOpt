import { randomUUID } from 'node:crypto';
import express from 'express';
import request from 'supertest';
import { QueryTypes } from 'sequelize';
import { createEngineeringRangeRouter } from '../src/routes/engineeringRangeRoutes';
import { engineeringFixture } from './fixtures/engineering';
import { SignalInstances } from '../src/services/SignalInstances';
import { errorHandler } from '../src/middleware/errorHandler';

it('previews source ranges for canonical project KIP and signal records without changing their text or review', async () => {
  const database = await engineeringFixture(':memory:');
  try {
    const app = express();
    app.use((req, _res, next) => {
      req.user = { id: Number(req.get('Actor') ?? 1), username: 'engineer', email: 'fixture@test', role: 'user' };
      next();
    });
    app.use('/projects', createEngineeringRangeRouter(database));
    app.use(errorHandler);
    const api = request(app);
    await database.query("UPDATE kips SET scale='0 – 1,5',measureUnit='МПа' WHERE deviceReferenceId=101");
    const url = '/projects/1/engineering/range-preview?kind=kip&id=101';
    const response = await api.get(url).expect(200).expect('Cache-Control', 'private, no-store');
    expect(response.body).toMatchObject({ status: 'candidate', source: { rangeText: '0 – 1,5', unitText: 'МПа' },
      value: { max: 1.5, siUnit: 'Pa', siMax: 1500000 } });
    await api.get(url).set('Actor', '2').expect(404);
    await api.get('/projects/2/engineering/range-preview?kind=kip&id=101').expect(404);

    const instances = new SignalInstances(database);
    const input = { deviceId: 101, signalId: 11, count: 1, nature: 'physical' as const };
    const preview = await instances.preview(1, input);
    const { instanceIds: [id] } = await instances.detail(1, { ...input, previewToken: preview.previewToken, requestKey: randomUUID() }, 1);
    const signal = await instances.get(1, id);
    await instances.update(1, id, { expectedUpdatedAt: signal.updatedAt,
      changes: { rangeMin: 0, rangeMax: 7200, measureUnit: 'm3/h', rangeText: '0-3600' } }, 1);
    const result = await api.get('/projects/1/engineering/range-preview?kind=signal&id=' + id).expect(200);
    expect(result.body).toMatchObject({ status: 'source_conflict', source: { numericMax: 7200, rangeText: '0-3600' } });
    expect(await instances.get(1, id)).toMatchObject({ review: 'unchecked', rangeMax: 7200, rangeText: '0-3600' });
    expect(await database.query('SELECT scale,measureUnit FROM kips WHERE deviceReferenceId=101', { type: QueryTypes.SELECT }))
      .toEqual([{ scale: '0 – 1,5', measureUnit: 'МПа' }]);
  } finally { await database.close(); }
});

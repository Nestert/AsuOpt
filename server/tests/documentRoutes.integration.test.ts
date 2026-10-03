import express from 'express';
import fs from 'fs';
import os from 'os';
import path from 'path';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { errorHandler, notFoundHandler } from '../src/middleware/errorHandler';
import { getJwtSecret } from '../src/config/env';
import { User } from '../src/models/User';

const mockScheduleComparison = jest.fn(
  async (_documentId: number, _baseVersionId: number, _targetVersionId: number) => ({
  id: 777,
  status: 'PENDING',
  })
);

jest.mock('../src/services/comparisonService', () => ({
  scheduleComparison: (documentId: number, baseVersionId: number, targetVersionId: number) =>
    mockScheduleComparison(documentId, baseVersionId, targetVersionId),
}));

describe('document routes', () => {
  const documentsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'asuopt-documents-'));
  let documentRoutes: express.Router;

  beforeAll(() => {
    process.env.DOCUMENTS_DIR = documentsDir;
    documentRoutes = require('../src/routes/documentRoutes').default;
  });

  afterAll(() => {
    delete process.env.DOCUMENTS_DIR;
    fs.rmSync(documentsDir, { recursive: true, force: true });
  });

  beforeEach(() => {
    mockScheduleComparison.mockClear();
  });

  const createApp = () => {
    const app = express();
    app.use(express.json());
    app.use('/api/documents', documentRoutes);
    app.use(notFoundHandler);
    app.use(errorHandler);
    return app;
  };

  const createAuthToken = async (): Promise<string> => {
    const user = await User.create({
      username: 'document_user',
      email: 'document_user@example.com',
      password: 'password123',
      role: 'user',
      isActive: true,
    });

    return jwt.sign(
      {
        id: user.id,
        username: user.username,
        email: user.email,
        role: user.role,
      },
      getJwtSecret(),
      { expiresIn: '1h' }
    );
  };

  it('creates, uploads a new version, downloads and deletes a document', async () => {
    const app = createApp();
    const token = await createAuthToken();

    const createResponse = await request(app)
      .post('/api/documents')
      .set('Authorization', `Bearer ${token}`)
      .field('projectId', '1')
      .field('name', 'Проектная спецификация')
      .attach('file', Buffer.from('first version'), {
        filename: 'spec.txt',
        contentType: 'text/plain',
      });

    expect(createResponse.status).toBe(201);
    expect(createResponse.body.latestVersion.versionNumber).toBe(1);
    expect(createResponse.body.latestVersion.filename).toBe('spec.txt');

    const documentId = createResponse.body.id;
    const firstVersionId = createResponse.body.latestVersion.id;

    const uploadResponse = await request(app)
      .post(`/api/documents/${documentId}/versions`)
      .set('Authorization', `Bearer ${token}`)
      .field('changeComment', 'second version')
      .attach('file', Buffer.from('second version'), {
        filename: 'spec-v2.txt',
        contentType: 'text/plain',
      });

    expect(uploadResponse.status).toBe(201);
    expect(uploadResponse.body.versionNumber).toBe(2);
    expect(uploadResponse.body.comparisonId).toBe(777);
    expect(mockScheduleComparison).toHaveBeenCalledWith(documentId, firstVersionId, uploadResponse.body.id);

    const downloadResponse = await request(app)
      .get(`/api/documents/${documentId}/versions/${firstVersionId}/download`)
      .set('Authorization', `Bearer ${token}`);

    expect(downloadResponse.status).toBe(200);
    expect(downloadResponse.headers['content-disposition']).toContain('spec.txt');

    const deleteResponse = await request(app)
      .delete(`/api/documents/${documentId}`)
      .set('Authorization', `Bearer ${token}`);

    expect(deleteResponse.status).toBe(200);
    expect(fs.existsSync(path.join(documentsDir, String(documentId)))).toBe(false);
  });
});

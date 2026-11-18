import { once } from 'node:events';
import { createServer } from 'node:http';
import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { User } from '../src/models/User';
import { getJwtSecret } from '../src/config/env';
import { attachRequestContext } from '../src/middleware/requestContext';
import { errorHandler, notFoundHandler } from '../src/middleware/errorHandler';
import authRoutes from '../src/routes/authRoutes';

const password = 'synthetic-current-password';
const username = 'session_engineer';
function testApp() {
  const application = express();
  application.use(express.json(), attachRequestContext);
  application.use('/api/auth', authRoutes);
  application.use(notFoundHandler, errorHandler);
  return application;
}

const server = createServer(testApp());
const app = () => request(server);
beforeAll(async () => { server.listen(0, '127.0.0.1'); await once(server, 'listening'); });
afterAll(() => new Promise<void>((resolve, reject) => server.close(error => { if (error) reject(error); else resolve(); })));

describe('persisted login sessions', () => {
  beforeEach(async () => {
    await User.create({ username, password, email: 'session_engineer@example.test', role: 'user', isActive: true });
  });

  it('revokes the token at logout while keeping a separate login active', async () => {
    const client = app();
    const enter = () => client.post('/api/auth/login').send({ username, password }).expect(200);
    const first = (await enter()).body.token, second = (await enter()).body.token;
    await client.get('/api/auth/me').set('Authorization', 'Bearer ' + first).expect(200);
    await client.post('/api/auth/logout').set('Authorization', 'Bearer ' + first).expect(200);
    await client.get('/api/auth/me').set('Authorization', 'Bearer ' + first).expect(401);
    await client.get('/api/auth/me').set('Authorization', 'Bearer ' + second).expect(200);
    expect(first).not.toBe(second);
  });

  it('rejects an expired server record even while its signed token is within the JWT lifetime', async () => {
    const api = app();
    const first = (await api.post('/api/auth/login').send({ username, password }).expect(200)).body.token;
    const claims = jwt.decode(first) as jwt.JwtPayload;
    expect(claims.id).toBeUndefined();
    await User.sequelize!.query('UPDATE auth_sessions SET created_at=:created,expires_at=:expired WHERE id=:id', {
      replacements: { created: claims.iat! - 2, expired: claims.iat! - 1, id: claims.sid },
    });
    await api.get('/api/auth/me').set('Authorization', 'Bearer ' + first).expect(401);
    await api.post('/api/auth/login').send({ username, password }).expect(200);
    const [rows] = await User.sequelize!.query('SELECT id FROM auth_sessions');
    expect(rows).toHaveLength(1);
  });

  it('requires sign-in once after upgrade for valid old-format tokens', async () => {
    const user = await User.findOne({ where: { username } });
    const oldFormat = jwt.sign({ id: user!.id, username, role: 'user' }, getJwtSecret(), { expiresIn: '1h' });
    await app().get('/api/auth/me').set('Authorization', 'Bearer ' + oldFormat).expect(401).expect(response => {
      expect(response.body.error.code).toBe('SESSION_REAUTH_REQUIRED');
    });
    const current = await app().post('/api/auth/login').send({ username, password }).expect(200);
    expect(current.body.user).toMatchObject({ id: user!.id, username, role: 'user' });
    expect(current.body.user.password).toBeUndefined();
  });
});

import express from 'express';
import request from 'supertest';

describe('auth registration hardening', () => {
  afterEach(() => {
    jest.resetModules();
    jest.dontMock('../src/config/env');
  });

  it('returns 403 when public registration is disabled', async () => {
    jest.resetModules();
    const actualEnv = jest.requireActual('../src/config/env');
    jest.doMock('../src/config/env', () => ({
      ...actualEnv,
      ALLOW_PUBLIC_REGISTRATION: false,
      isProduction: true,
    }));

    const authRoutes = require('../src/routes/authRoutes').default;
    const { errorHandler, notFoundHandler } = require('../src/middleware/errorHandler');

    const app = express();
    app.use(express.json());
    app.use('/api/auth', authRoutes);
    app.use(notFoundHandler);
    app.use(errorHandler);

    const response = await request(app)
      .post('/api/auth/register')
      .send({
        username: 'new_user',
        email: 'new_user@example.com',
        password: 'password123',
      });

    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe('REGISTRATION_DISABLED');
    expect((await request(app).get('/api/auth/config')).body).toEqual({ publicRegistration: false });
  });

  it('allows session/config reads while limiting shared login and registration attempts', async () => {
    jest.resetModules();
    const actualEnv = jest.requireActual('../src/config/env');
    jest.doMock('../src/config/env', () => ({ ...actualEnv, isTest: false }));
    const app = express();
    const { attachRequestContext } = require('../src/middleware/requestContext');
    app.use(attachRequestContext);
    app.use(express.json());
    app.use('/api/auth', require('../src/routes/authRoutes').default);
    app.use(require('../src/middleware/errorHandler').errorHandler);
    for (let i = 0; i < 70; i++) {
      expect((await request(app).get('/api/auth/me')).status).toBe(401);
      expect((await request(app).get('/api/auth/config')).status).toBe(200);
    }
    for (let i = 0; i < 50; i++) {
      expect((await request(app).post(i % 2 ? '/api/auth/REGISTER/' : '/api/auth/login').send({})).status).toBe(400);
    }
    const blocked = await request(app).post('/api/auth/login').send({});
    expect(blocked.status).toBe(429);
    expect(blocked.body.error).toMatchObject({ code: 'AUTH_RATE_LIMITED', requestId: expect.any(String) });
    expect((await request(app).get('/api/auth/config')).status).toBe(200);
    expect((await request(app).get('/api/auth/me')).status).toBe(401);
  });
});

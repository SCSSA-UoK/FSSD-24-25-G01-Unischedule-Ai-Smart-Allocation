// Existing endpoint suites use fixtures and in-memory storage explicitly.
process.env.USE_MOCK_CLIENTS = 'true';
process.env.OPERATIONS_JWT_SECRET = 'operations-test-only-secret-key';
process.env.VERIFY_AUTH_VIA_PLATFORM = 'false';

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const request = require('supertest');
const { createApp } = require('../app');
const { storage } = require('../services/storage');
const { signAuthToken, createAuthMiddleware } = require('../middleware/auth');
const { createAuthRouter } = require('../routes/auth');
const { errorHandler } = require('../middleware/error-handler');

test('operations service - JWT role verification & header spoofing protection suite', async (t) => {
  const app = createApp();

  t.beforeEach(async () => {
    await storage.clear();
  });

  await t.test('rejects spoofed x-user-role: admin header without verified Bearer token', async () => {
    const created = await request(app)
      .post('/operations/disruptions')
      .send({
        type: 'lecturer_unavailable',
        scenarioId: 'scenario-demo-01',
        scenarioRevision: 2,
        affectedSessionIds: ['S001'],
        lecturerId: 'L001',
        startAt: '2026-11-02T09:00:00+05:30',
        endAt: '2026-11-02T11:00:00+05:30',
        description: 'Testing header spoofing protection.'
      })
      .expect(201);

    // Spoofed x-user-role header without token -> 401 UNAUTHORIZED
    const unauthDecision = await request(app)
      .post(`/operations/cases/${created.body.caseId}/decision`)
      .set('x-user-role', 'admin')
      .set('x-user-id', 'spoofed-admin')
      .send({
        decision: 'reject',
        scenarioRevision: 2,
        reason: 'Spoofed header attempt.'
      })
      .expect(401);
    assert.equal(unauthDecision.body.code, 'UNAUTHORIZED');

    // Spoofed x-user-role: admin header combined with a lecturer JWT -> 403 FORBIDDEN
    const lecturerToken = signAuthToken({ userId: 'L001', role: 'lecturer' });
    const escalated = await request(app)
      .post(`/operations/cases/${created.body.caseId}/decision`)
      .set('Authorization', `Bearer ${lecturerToken}`)
      .set('x-user-role', 'admin')
      .send({
        decision: 'reject',
        scenarioRevision: 2,
        reason: 'Privilege escalation attempt via header.'
      })
      .expect(403);
    assert.equal(escalated.body.code, 'FORBIDDEN');

    // Recovery action (investigations / sync-constraints / priority) also rejects lecturer JWT
    const recoveryBlocked = await request(app)
      .post(`/operations/cases/${created.body.caseId}/investigations`)
      .set('Authorization', `Bearer ${lecturerToken}`)
      .set('x-user-role', 'admin')
      .send({})
      .expect(403);
    assert.equal(recoveryBlocked.body.code, 'FORBIDDEN');
  });

  await t.test('rejects tampered, wrong-secret, alg:none, and expired tokens', async () => {
    const validAdmin = signAuthToken({ userId: 'admin-01', role: 'admin' });
    const [h, , s] = validAdmin.split('.');
    const forgedPayload = Buffer.from(
      JSON.stringify({ sub: 'attacker', role: 'admin', exp: Math.floor(Date.now() / 1000) + 3600 })
    ).toString('base64url');
    const tampered = `${h}.${forgedPayload}.${s}`;

    await request(app)
      .get('/operations/notifications')
      .set('Authorization', `Bearer ${tampered}`)
      .expect(401);

    const wrongSecret = signAuthToken(
      { userId: 'admin-01', role: 'admin' },
      { secret: 'completely-different-secret-key-12345' }
    );
    await request(app)
      .get('/operations/notifications')
      .set('Authorization', `Bearer ${wrongSecret}`)
      .expect(401);

    const algNoneHeader = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
    const unsigned = `${algNoneHeader}.${forgedPayload}.`;
    await request(app)
      .get('/operations/notifications')
      .set('Authorization', `Bearer ${unsigned}`)
      .expect(401);

    const expired = signAuthToken(
      { userId: 'admin-01', role: 'admin', expiresInSeconds: -10 }
    );
    const expiredRes = await request(app)
      .get('/operations/notifications')
      .set('Authorization', `Bearer ${expired}`)
      .expect(401);
    assert.equal(expiredRes.body.code, 'TOKEN_EXPIRED');
  });

  await t.test('normalizes Spring Security ROLE_ADMIN claims and ignores spoofed x-user-id', async () => {
    const created = await request(app)
      .post('/operations/disruptions')
      .send({
        type: 'lecturer_unavailable',
        scenarioId: 'scenario-demo-01',
        scenarioRevision: 2,
        affectedSessionIds: ['S001'],
        lecturerId: 'L001',
        startAt: '2026-11-02T09:00:00+05:30',
        endAt: '2026-11-02T11:00:00+05:30',
        description: 'Testing ROLE_ADMIN claim normalization.'
      })
      .expect(201);

    const springRoleToken = signAuthToken({ userId: 'verified-admin-99', role: 'ROLE_ADMIN' });

    await request(app)
      .patch(`/operations/cases/${created.body.caseId}/priority`)
      .set('Authorization', `Bearer ${springRoleToken}`)
      .set('x-user-id', 'spoofed-other-actor')
      .send({ priority: 'critical', reason: 'Verified admin priority escalation.' })
      .expect(200);

    const logs = await storage.getAuditLogsByCaseId(created.body.caseId);
    assert.equal(logs[logs.length - 1].actorId, 'verified-admin-99');
  });

  await t.test('live mode fails closed without JWT_SECRET and disables dev-token endpoint', async () => {
    const liveConfig = () => ({
      useMockClients: false,
      jwtSecret: null,
      verifyAuthViaPlatform: false,
      platformBaseUrl: 'http://localhost:8081'
    });

    const liveAuth = createAuthMiddleware({ configProvider: liveConfig });
    const liveApp = express();
    liveApp.use(express.json());
    liveApp.use(createAuthRouter({ configProvider: liveConfig }));
    liveApp.post('/protected-admin', liveAuth.requireAdmin, (req, res) => {
      res.status(200).json({ user: req.auth });
    });
    liveApp.use(errorHandler);

    // dev-token must return 404 when useMockClients=false
    await request(liveApp)
      .post('/operations/auth/dev-token')
      .send({ role: 'admin' })
      .expect(404);

    // Without configured secret in live mode, token signed with dev mock secret must fail closed (503)
    const devToken = signAuthToken({ userId: 'admin-01', role: 'admin' });
    const closedRes = await request(liveApp)
      .post('/protected-admin')
      .set('Authorization', `Bearer ${devToken}`)
      .expect(503);
    assert.equal(closedRes.body.code, 'AUTH_NOT_CONFIGURED');
  });

  await t.test('supports verifying token via Platform /api/auth/me when enabled', async () => {
    const platformConfig = () => ({
      useMockClients: false,
      jwtSecret: null,
      verifyAuthViaPlatform: true,
      platformBaseUrl: 'http://platform.internal'
    });

    const mockFetch = async (url, options) => {
      assert.equal(url, 'http://platform.internal/api/auth/me');
      if (options.headers.Authorization === 'Bearer valid-platform-token') {
        return {
          status: 200,
          ok: true,
          json: async () => ({ userId: 'plat-admin-1', roles: ['ROLE_ADMIN'] })
        };
      }
      return { status: 401, ok: false, json: async () => ({}) };
    };

    const platformAuth = createAuthMiddleware({
      configProvider: platformConfig,
      fetchImpl: mockFetch
    });

    const platApp = express();
    platApp.get('/admin-check', platformAuth.requireAdmin, (req, res) => {
      res.status(200).json(req.auth);
    });
    platApp.use(errorHandler);

    const okRes = await request(platApp)
      .get('/admin-check')
      .set('Authorization', 'Bearer valid-platform-token')
      .expect(200);
    assert.equal(okRes.body.userId, 'plat-admin-1');
    assert.equal(okRes.body.role, 'admin');

    await request(platApp)
      .get('/admin-check')
      .set('Authorization', 'Bearer invalid-platform-token')
      .expect(401);
  });
});

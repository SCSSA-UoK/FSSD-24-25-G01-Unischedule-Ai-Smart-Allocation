// Existing endpoint suites use fixtures and in-memory storage explicitly.
process.env.USE_MOCK_CLIENTS = 'true';
process.env.OPERATIONS_JWT_SECRET = 'operations-test-only-secret-key';
process.env.VERIFY_AUTH_VIA_PLATFORM = 'false';

const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { createApp } = require('../app');
const { storage } = require('../services/storage');
const { agentClient } = require('../clients/agent-client');
const { platformClient } = require('../clients/platform-client');
const { signAuthToken } = require('../middleware/auth');

function bearerFor(userId, role) {
  return `Bearer ${signAuthToken({ userId, role })}`;
}

async function seedAwaitingApprovalCase(app, overrides = {}) {
  const createRes = await request(app)
    .post('/operations/disruptions')
    .send({
      type: 'lecturer_unavailable',
      scenarioId: 'scenario-demo-01',
      scenarioRevision: 3,
      affectedSessionIds: ['S001'],
      lecturerId: 'L001',
      startAt: '2026-11-02T09:00:00+05:30',
      endAt: '2026-11-02T11:00:00+05:30',
      priority: 'high',
      description: 'Lecturer unavailable for Monday session.',
      ...overrides
    })
    .expect(201);

  const { caseId } = createRes.body;

  await request(app)
    .post(`/operations/cases/${caseId}/investigations`)
    .set('Authorization', bearerFor('operator-01', 'operator'))
    .send({})
    .expect(202);

  const recRes = await request(app)
    .get(`/operations/cases/${caseId}/recommendations`)
    .expect(200);

  return {
    caseId,
    plan: recRes.body.plans[0],
    scenarioRevision: recRes.body.scenarioRevision
  };
}

test('operations service - Part 4 admin decisions & platform apply suite', async (t) => {
  const app = createApp();
  const adminAuth = bearerFor('admin-01', 'admin');

  t.beforeEach(async () => {
    await storage.clear();
    agentClient.clearMockRuns();
    platformClient.clearMockApplications();
  });

  await t.test('blocks unauthenticated requests (401) and non-admin JWT roles (403)', async () => {
    const { caseId, plan, scenarioRevision } = await seedAwaitingApprovalCase(app);

    const noToken = await request(app)
      .post(`/operations/cases/${caseId}/decision`)
      .send({
        decision: 'approve',
        recoveryPlanId: plan.recoveryPlanId,
        scenarioRevision,
        reason: 'Missing bearer token.'
      })
      .expect(401);
    assert.equal(noToken.body.code, 'UNAUTHORIZED');

    for (const role of ['lecturer', 'agent', 'student', 'operator']) {
      const res = await request(app)
        .post(`/operations/cases/${caseId}/decision`)
        .set('Authorization', bearerFor(`${role}-01`, role))
        .send({
          decision: 'approve',
          recoveryPlanId: plan.recoveryPlanId,
          scenarioRevision,
          reason: 'Unauthorized approval attempt.'
        })
        .expect(403);
      assert.equal(res.body.code, 'FORBIDDEN');
    }
  });

  await t.test('approves validated plan and applies via platform adapter', async () => {
    const { caseId, plan, scenarioRevision } = await seedAwaitingApprovalCase(app);

    const approveRes = await request(app)
      .post(`/operations/cases/${caseId}/decision`)
      .set('Authorization', adminAuth)
      .set('idempotency-key', 'approve-001')
      .send({
        decision: 'approve',
        recoveryPlanId: plan.recoveryPlanId,
        scenarioRevision,
        planHash: plan.planHash,
        reason: 'Lecturer and student group are available on Tuesday.'
      })
      .expect(202);

    assert.equal(approveRes.body.status, 'approved');
    assert.equal(approveRes.body.applicationStatus, 'queued');
    assert.ok(approveRes.body.decisionId.startsWith('decision-'));

    const applyRes = await request(app)
      .post(`/operations/cases/${caseId}/apply`)
      .set('Authorization', adminAuth)
      .expect(200);

    assert.equal(applyRes.body.status, 'applied');
    assert.ok(applyRes.body.applicationId.startsWith('application-'));
    assert.equal(applyRes.body.previousRevision, 3);
    assert.equal(applyRes.body.scenarioRevision, 4);
    assert.equal(applyRes.body.isMock, true);

    const replayApply = await request(app)
      .post(`/operations/cases/${caseId}/apply`)
      .set('Authorization', adminAuth)
      .expect(200);
    assert.equal(replayApply.body.applicationId, applyRes.body.applicationId);

    const decisionsRes = await request(app)
      .get(`/operations/cases/${caseId}/decisions`)
      .expect(200);
    assert.equal(decisionsRes.body.count, 1);
    assert.equal(decisionsRes.body.items[0].actorId, 'admin-01');
    assert.equal(decisionsRes.body.items[0].planHash, plan.planHash);

    const logs = await storage.getAuditLogsByCaseId(caseId);
    const events = logs.map((l) => l.eventType);
    assert.ok(events.includes('CASE_APPROVED'));
    assert.ok(events.includes('APPLICATION_REQUESTED'));
    assert.ok(events.includes('CASE_APPLIED'));
  });

  await t.test('supports decision idempotency replay and detects key conflict', async () => {
    const { caseId, plan, scenarioRevision } = await seedAwaitingApprovalCase(app);
    const body = {
      decision: 'approve',
      recoveryPlanId: plan.recoveryPlanId,
      scenarioRevision,
      reason: 'Approve with idempotency key.'
    };

    const first = await request(app)
      .post(`/operations/cases/${caseId}/decision`)
      .set('Authorization', adminAuth)
      .set('idempotency-key', 'dec-key-1')
      .send(body)
      .expect(202);

    const replay = await request(app)
      .post(`/operations/cases/${caseId}/decision`)
      .set('Authorization', adminAuth)
      .set('idempotency-key', 'dec-key-1')
      .send(body)
      .expect(202);

    assert.equal(first.body.decisionId, replay.body.decisionId);

    const conflict = await request(app)
      .post(`/operations/cases/${caseId}/decision`)
      .set('Authorization', adminAuth)
      .set('idempotency-key', 'dec-key-1')
      .send({ ...body, reason: 'Different reason for same key.' })
      .expect(409);

    assert.equal(conflict.body.code, 'IDEMPOTENCY_CONFLICT');
  });

  await t.test('administrator rejection records audit reason and prevents apply', async () => {
    const { caseId, scenarioRevision } = await seedAwaitingApprovalCase(app);

    const rejectRes = await request(app)
      .post(`/operations/cases/${caseId}/decision`)
      .set('Authorization', bearerFor('admin-02', 'administrator'))
      .send({
        decision: 'reject',
        scenarioRevision,
        reason: 'Proposed Tuesday slot clashes with department seminar.'
      })
      .expect(200);

    assert.equal(rejectRes.body.status, 'rejected');
    assert.ok(rejectRes.body.decisionId.startsWith('decision-'));

    const applyRejected = await request(app)
      .post(`/operations/cases/${caseId}/apply`)
      .set('Authorization', adminAuth)
      .expect(409);

    assert.equal(applyRejected.body.code, 'INVALID_STATE_TRANSITION');
  });

  await t.test('marks case stale on scenarioRevision mismatch during decision', async () => {
    const { caseId, plan } = await seedAwaitingApprovalCase(app, { scenarioRevision: 4 });

    const res = await request(app)
      .post(`/operations/cases/${caseId}/decision`)
      .set('Authorization', adminAuth)
      .send({
        decision: 'approve',
        recoveryPlanId: plan.recoveryPlanId,
        scenarioRevision: 3,
        reason: 'Attempting approval on outdated revision.'
      })
      .expect(409);

    assert.equal(res.body.code, 'STALE_SCENARIO');

    const staleCase = await storage.getRecoveryRequestById(caseId);
    assert.equal(staleCase.status, 'stale');
  });

  await t.test('rejects mismatched planHash and concurrent stale version', async () => {
    const { caseId, plan, scenarioRevision } = await seedAwaitingApprovalCase(app);

    const tampered = await request(app)
      .post(`/operations/cases/${caseId}/decision`)
      .set('Authorization', adminAuth)
      .send({
        decision: 'approve',
        recoveryPlanId: plan.recoveryPlanId,
        scenarioRevision,
        planHash: 'tampered-hash-value',
        reason: 'Hash mismatch test.'
      })
      .expect(409);
    assert.equal(tampered.body.code, 'PLAN_MISMATCH');

    const staleVersion = await request(app)
      .post(`/operations/cases/${caseId}/decision`)
      .set('Authorization', adminAuth)
      .send({
        decision: 'approve',
        recoveryPlanId: plan.recoveryPlanId,
        scenarioRevision,
        version: 1,
        reason: 'Concurrent decision with outdated case version.'
      })
      .expect(409);
    assert.equal(staleVersion.body.code, 'VERSION_CONFLICT');
  });

  await t.test('handles platform apply stale 409 and timeout 504 reconciling states', async () => {
    const staleSeed = await seedAwaitingApprovalCase(app, { scenarioId: 'scenario-stale-apply' });

    await request(app)
      .post(`/operations/cases/${staleSeed.caseId}/decision`)
      .set('Authorization', adminAuth)
      .send({
        decision: 'approve',
        recoveryPlanId: staleSeed.plan.recoveryPlanId,
        scenarioRevision: staleSeed.scenarioRevision,
        reason: 'Approve before platform revision changes.'
      })
      .expect(202);

    const staleApply = await request(app)
      .post(`/operations/cases/${staleSeed.caseId}/apply`)
      .set('Authorization', adminAuth)
      .expect(409);
    assert.equal(staleApply.body.code, 'STALE_SCENARIO');
    assert.equal((await storage.getRecoveryRequestById(staleSeed.caseId)).status, 'stale');

    const timeoutSeed = await seedAwaitingApprovalCase(app, { scenarioId: 'scenario-timeout-apply' });

    await request(app)
      .post(`/operations/cases/${timeoutSeed.caseId}/decision`)
      .set('Authorization', adminAuth)
      .send({
        decision: 'approve',
        recoveryPlanId: timeoutSeed.plan.recoveryPlanId,
        scenarioRevision: timeoutSeed.scenarioRevision,
        reason: 'Approve before platform timeout.'
      })
      .expect(202);

    const timeoutApply = await request(app)
      .post(`/operations/cases/${timeoutSeed.caseId}/apply`)
      .set('Authorization', adminAuth)
      .expect(504);
    assert.equal(timeoutApply.body.code, 'PLATFORM_TIMEOUT');

    const reconcilingCase = await storage.getRecoveryRequestById(timeoutSeed.caseId);
    assert.equal(reconcilingCase.status, 'application_failed');
    assert.equal(reconcilingCase.applicationStatus, 'reconciling');
    assert.equal(reconcilingCase.reconciling, true);
  });
});

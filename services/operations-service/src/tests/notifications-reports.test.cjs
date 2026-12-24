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

async function runFullRecoveryFlow(app, overrides = {}) {
  const lecturerAuth = bearerFor('L001', 'lecturer');
  const operatorAuth = bearerFor('operator-01', 'operator');
  const adminAuth = bearerFor('admin-01', 'admin');

  const createRes = await request(app)
    .post('/operations/disruptions')
    .set('Authorization', lecturerAuth)
    .send({
      type: 'lecturer_unavailable',
      scenarioId: 'scenario-demo-01',
      scenarioRevision: 2,
      affectedSessionIds: ['S001'],
      lecturerId: 'L001',
      startAt: '2026-11-02T09:00:00+05:30',
      endAt: '2026-11-02T11:00:00+05:30',
      priority: 'high',
      description: 'Lecturer absent for Monday lecture.',
      ...overrides
    })
    .expect(201);

  const { caseId } = createRes.body;

  await request(app)
    .post(`/operations/cases/${caseId}/sync-constraints`)
    .set('Authorization', operatorAuth)
    .expect(200);

  await request(app)
    .post(`/operations/cases/${caseId}/investigations`)
    .set('Authorization', operatorAuth)
    .send({})
    .expect(202);

  const recRes = await request(app)
    .get(`/operations/cases/${caseId}/recommendations`)
    .expect(200);

  const plan = recRes.body.plans[0];

  await request(app)
    .post(`/operations/cases/${caseId}/decision`)
    .set('Authorization', adminAuth)
    .send({
      decision: 'approve',
      recoveryPlanId: plan.recoveryPlanId,
      scenarioRevision: recRes.body.scenarioRevision,
      reason: 'Approved Tuesday slot in ROOM_C.'
    })
    .expect(202);

  const applyRes = await request(app)
    .post(`/operations/cases/${caseId}/apply`)
    .set('Authorization', adminAuth)
    .expect(200);

  return { caseId, applyBody: applyRes.body };
}

test('operations service - Part 5 notifications, history & reports suite', async (t) => {
  const app = createApp();
  const lecturerAuth = bearerFor('L001', 'lecturer');
  const otherUserAuth = bearerFor('other-user', 'lecturer');
  const adminAuth = bearerFor('admin-01', 'admin');

  t.beforeEach(async () => {
    await storage.clear();
    agentClient.clearMockRuns();
    platformClient.clearMockApplications();
  });

  await t.test('end-to-end flow queues notifications, tracks history, and computes reports', async () => {
    const { caseId, applyBody } = await runFullRecoveryFlow(app);
    assert.equal(applyBody.status, 'applied');
    assert.ok(applyBody.notificationsQueued >= 2);

    const notifRes = await request(app)
      .get('/operations/notifications')
      .set('Authorization', lecturerAuth)
      .expect(200);

    assert.equal(notifRes.body.count, 1);
    const notif = notifRes.body.items[0];
    assert.equal(notif.deliveryStatus, 'delivered');
    assert.equal(notif.read, false);
    assert.ok(notif.message.includes('simulated'));

    await request(app)
      .patch(`/operations/notifications/${notif.notificationId}`)
      .set('Authorization', otherUserAuth)
      .expect(403);

    const marked = await request(app)
      .patch(`/operations/notifications/${notif.notificationId}`)
      .set('Authorization', lecturerAuth)
      .expect(200);
    assert.equal(marked.body.read, true);
    assert.ok(marked.body.readAt);

    const historyRes = await request(app)
      .get(`/operations/cases/${caseId}/history`)
      .expect(200);
    assert.equal(historyRes.body.caseId, caseId);
    const eventTypes = historyRes.body.items.map((e) => e.eventType);
    assert.ok(eventTypes.includes('DISRUPTION_REPORTED'));
    assert.ok(eventTypes.includes('CONSTRAINT_SYNCED'));
    assert.ok(eventTypes.includes('INVESTIGATION_STARTED'));
    assert.ok(eventTypes.includes('RECOMMENDATIONS_READY'));
    assert.ok(eventTypes.includes('CASE_APPROVED'));
    assert.ok(eventTypes.includes('CASE_APPLIED'));
    assert.ok(eventTypes.includes('NOTIFICATION_SENT'));

    const reportRes = await request(app)
      .get('/operations/reports')
      .expect(200);
    assert.equal(reportRes.body.summary.totalCases, 1);
    assert.equal(reportRes.body.summary.appliedCases, 1);
    assert.equal(reportRes.body.summary.openBacklogCount, 0);
    assert.equal(reportRes.body.summary.appliedRecoveryRate, 1);
    assert.equal(reportRes.body.summary.applicationSuccessRate, 1);
    assert.equal(reportRes.body.notifications.deliveryRate, 1);
    assert.equal(typeof reportRes.body.timingMs.medianReportToApplicationMs, 'number');
  });

  await t.test('notification failure keeps case applied and supports admin retry', async () => {
    const { caseId } = await runFullRecoveryFlow(app, { lecturerId: 'SIMULATE_NOTIFY_FAIL' });

    const caseState = await storage.getRecoveryRequestById(caseId);
    assert.equal(caseState.status, 'applied');

    const failedList = await request(app)
      .get('/operations/notifications?deliveryStatus=failed')
      .set('Authorization', adminAuth)
      .expect(200);

    assert.equal(failedList.body.count, 1);
    const failedNotif = failedList.body.items[0];
    assert.equal(failedNotif.recipientId, 'SIMULATE_NOTIFY_FAIL');

    const retried = await request(app)
      .post(`/operations/notifications/${failedNotif.notificationId}/retry`)
      .set('Authorization', adminAuth)
      .expect(200);

    assert.equal(retried.body.deliveryStatus, 'delivered');
    assert.equal(retried.body.attempts, 2);
  });

  await t.test('GET /operations/reports returns null rates on empty cohort and validates dates', async () => {
    const emptyReport = await request(app).get('/operations/reports').expect(200);
    assert.equal(emptyReport.body.summary.totalCases, 0);
    assert.equal(emptyReport.body.summary.appliedRecoveryRate, null);
    assert.equal(emptyReport.body.summary.applicationSuccessRate, null);
    assert.equal(emptyReport.body.notifications.deliveryRate, null);

    const badDate = await request(app)
      .get('/operations/reports?from=not-a-date')
      .expect(400);
    assert.equal(badDate.body.code, 'VALIDATION_ERROR');
  });
});

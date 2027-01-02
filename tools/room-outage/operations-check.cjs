const assert = require('node:assert/strict');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { createFixture } = require('./fixture.cjs');

// Operations owns mutable singleton stores. Keep their test configuration and
// replacements in a separate process; never start its database-connected server.
async function runOperationsCheck(allocationRound) {
  return new Promise((resolve, reject) => {
    const allowed = new Set(['path', 'systemroot', 'windir', 'comspec', 'temp', 'tmp', 'tmpdir', 'home', 'userprofile', 'appdata', 'localappdata', 'pathext']);
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => allowed.has(key.toLowerCase())));
    const child = spawn(process.execPath, [__filename, '--worker'], { windowsHide: true, env, stdio: ['pipe', 'pipe', 'pipe'] });
    let output = '';
    let errors = '';
    const timer = setTimeout(() => { child.kill(); reject(Error('The isolated Operations regression timed out.')); }, 15000);
    child.stdout.on('data', chunk => { output += chunk.toString(); });
    child.stderr.on('data', chunk => { errors += chunk.toString(); });
    child.once('error', error => { clearTimeout(timer); reject(error); });
    child.once('exit', code => {
      clearTimeout(timer);
      if (code !== 0) return reject(Error(`The isolated Operations regression failed: ${errors.slice(0, 1500)}`));
      try { resolve(JSON.parse(output)); } catch { reject(Error('The Operations regression did not return its JSON report.')); }
    });
    child.stdin.end(JSON.stringify(allocationRound));
  });
}

async function worker(allocationRound, preview) {
  const root = path.resolve(__dirname, '../..');
  const service = path.join(root, 'services/operations-service/src');
  // This is an explicit test dependency injection before any singleton loads.
  // Replacing loadConfig avoids dotenv and ensures no database URI is consumed.
  const secret = require('node:crypto').randomUUID();
  require(path.join(service, 'config/env')).loadConfig = () => ({
    useMockClients: true, allowInMemoryStorage: true, verifyAuthViaPlatform: false,
    jwtSecret: secret, timezone: 'Asia/Colombo',
  });
  const { createApp } = require(path.join(service, 'app'));
  const { storage } = require(path.join(service, 'services/storage'));
  const { agentClient } = require(path.join(service, 'clients/agent-client'));
  const { platformClient } = require(path.join(service, 'clients/platform-client'));
  const { signAuthToken } = require(path.join(service, 'middleware/auth'));
  const fixture = createFixture();
  assert.equal(allocationRound.syntheticAssessment.source, 'owned synthetic Platform peer');
  assert.equal(allocationRound.syntheticAssessment.status, 'valid');
  const candidate = allocationRound.syntheticAssessment.candidate;
  assert.deepEqual(candidate.moves, allocationRound.proposal.candidates[0].moves);
  const operator = `Bearer ${signAuthToken({ userId: 'outage-operator', role: 'operator' })}`;
  const admin = `Bearer ${signAuthToken({ userId: 'outage-admin', role: 'admin' })}`;
  const student = `Bearer ${signAuthToken({ userId: 'outage-student', role: 'student' })}`;
  let mode = 'plan';
  let assignments;
  let revision;
  let applications;
  let applicationCount;
  const referenceBefore = structuredClone(fixture.referenceRecords);
  const officialBefore = structuredClone(fixture.sessions);
  const checks = [];
  const passed = name => checks.push({ name, status: 'passed' });

  agentClient.mockGetRunResult = async runId => {
    if (mode === 'outage') throw Object.assign(Error('Owned synthetic Agent unavailable.'), { status: 503, code: 'AGENT_UNAVAILABLE' });
    const run = agentClient.mockRuns.get(runId);
    assert.ok(run);
    const assessed = preview ? await preview.reassess() : candidate;
    return { runId, status: mode === 'none' ? 'no_solution' : 'completed', isMock: true,
      plans: mode === 'none' ? [] : [{ recoveryPlanId: 'outage-manual-contract-plan', candidateId: assessed.candidateId,
        scenarioRevision: run.scenarioRevision, validationStatus: 'valid', isMockValidation: true,
        validationReference: 'owned-synthetic-assessment', moves: structuredClone(assessed.moves),
        explanation: preview
          ? 'Synthetic case. Allocation ranked ' + assessed.moves[0].toRoomId + ' first at cost ' +
            allocationRound.rankedCandidate.cost + '. Platform assessment is simulated. No AI model was called.'
          : 'Manual contract-test handoff of an Allocation proposal. No AI model generated this explanation.' }],
    };
  };
  platformClient.applyApprovedPlan = async input => {
    if (applications.has(input.idempotencyKey)) return applications.get(input.idempotencyKey);
    assert.equal(input.scenarioId, fixture.scenarioId);
    if (input.scenarioRevision !== revision) throw Object.assign(Error('Synthetic scenario changed.'), { status: 409, code: 'STALE_SCENARIO' });
    assert.deepEqual(input.moves, candidate.moves);
    if (preview) {
      await preview.reassess();
      // A concurrent request may have finished while Allocation was running.
      if (applications.has(input.idempotencyKey)) return applications.get(input.idempotencyKey);
      if (input.scenarioRevision !== revision) {
        throw Object.assign(Error('Synthetic scenario changed.'), { status: 409, code: 'STALE_SCENARIO' });
      }
    }
    const next = structuredClone(assignments);
    for (const move of input.moves) {
      const session = next.find(item => item.sessionId === move.sessionId);
      assert.equal(session.roomId, move.fromRoomId);
      assert.equal(session.startAt, move.startAt);
      assert.equal(session.endAt, move.endAt);
      session.roomId = move.toRoomId;
    }
    assignments = next;
    const receipt = { applicationId: 'owned-synthetic-application-1', scenarioId: fixture.scenarioId,
      previousRevision: revision, scenarioRevision: ++revision, status: 'applied', isMock: true, mode: 'mock' };
    applicationCount++;
    applications.set(input.idempotencyKey, receipt);
    return receipt;
  };
  if (preview) {
    assignments = structuredClone(fixture.sessions);
    revision = fixture.scenarioRevision;
    applications = new Map();
    applicationCount = 0;
    return { app: createApp(), snapshot: () => ({ assignments: structuredClone(assignments), applicationCount }) };
  }
  const server = createApp().listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => { server.once('listening', resolve); server.once('error', reject); });
  const origin = `http://127.0.0.1:${server.address().port}`;
  async function api(route, body, auth, extra = {}) {
    const response = await fetch(origin + route, { method: body === undefined ? 'GET' : 'POST',
      headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(auth ? { authorization: auth } : {}), ...extra },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(4000), redirect: 'error' });
    return { status: response.status, body: await response.json() };
  }
  async function seed(nextMode = 'plan') {
    await storage.clear(); agentClient.clearMockRuns();
    mode = nextMode; assignments = structuredClone(fixture.sessions); revision = fixture.scenarioRevision;
    applications = new Map(); applicationCount = 0;
    const report = await api('/operations/disruptions', { type: 'room_maintenance', scenarioId: fixture.scenarioId,
      scenarioRevision: fixture.scenarioRevision - 1, affectedSessionIds: allocationRound.affectedSessionIds, roomId: 'A7406', lecturerId: 'LECTURER_TARGET',
      startAt: fixture.restrictions[0].startAt, endAt: fixture.restrictions[0].endAt, priority: 'high',
      description: fixture.restrictions[0].reason }, undefined, { 'x-user-id': 'outage-reporter' });
    assert.equal(report.status, 201);
    const stored = await storage.getDisruptionById(report.body.disruptionId);
    assert.equal(stored.roomId, fixture.restrictions[0].roomId);
    assert.equal(Date.parse(stored.startAt), Date.parse(fixture.restrictions[0].startAt));
    assert.equal(Date.parse(stored.endAt), Date.parse(fixture.restrictions[0].endAt));
    assert.equal(stored.description, 'Emergency maintenance');
    assert.deepEqual(stored.affectedSessionIds, ['OUTAGE_TARGET']);
    const route = `/operations/cases/${report.body.caseId}`;
    assert.equal((await api(`${route}/sync-constraints`, {}, operator)).status, 200);
    assert.equal((await api(`${route}/investigations`, {}, operator)).status, 202);
    return { route, report: report.body, recommendations: await api(`${route}/recommendations`) };
  }
  const decision = plan => ({ decision: 'approve', recoveryPlanId: plan.recoveryPlanId,
    scenarioRevision: fixture.scenarioRevision, planHash: plan.planHash, reason: 'Synthetic administrator decision for the isolated contract check.' });
  try {
    const approved = await seed();
    assert.equal(approved.recommendations.status, 200);
    assert.equal(approved.recommendations.body.isMock, true);
    const plan = approved.recommendations.body.plans[0];
    const before = structuredClone(assignments);
    assert.deepEqual(plan.moves, candidate.moves);
    assert.equal((await api(`${approved.route}/decision`, decision(plan))).status, 401);
    assert.equal((await api(`${approved.route}/decision`, decision(plan), student)).status, 403);
    passed('missing and student authorization cannot approve the contract plan');
    const headers = { 'idempotency-key': 'outage-approval-one' };
    const first = await api(`${approved.route}/decision`, decision(plan), admin, headers);
    const replay = await api(`${approved.route}/decision`, decision(plan), admin, headers);
    assert.equal(first.status, 202); assert.equal(replay.body.decisionId, first.body.decisionId);
    assert.equal((await api(`${approved.route}/apply`, {}, admin)).status, 200);
    const notifications = await api('/operations/notifications', undefined, admin);
    assert.equal(notifications.status, 200);
    assert.equal(notifications.body.count, 3);
    for (const item of notifications.body.items) {
      assert.equal(item.caseId, approved.report.caseId);
      assert.equal(item.channel, 'in_app');
      assert.equal(item.deliveryStatus, 'delivered');
      assert.equal(item.template, 'SIMULATED_RECOVERY_APPLIED');
      assert.match(item.message, /OUTAGE_TARGET: A7406 -> A11201/);
    }
    const notificationIds = notifications.body.items.map(item => item.notificationId).sort();
    assert.equal((await api(`${approved.route}/apply`, {}, admin)).status, 200);
    const repeatedNotifications = await api('/operations/notifications', undefined, admin);
    assert.deepEqual(repeatedNotifications.body.items.map(item => item.notificationId).sort(), notificationIds);
    assert.equal(applicationCount, 1);
    assert.equal(assignments.filter((item, index) => item.roomId !== before[index].roomId).length, 1);
    assert.equal(assignments[0].roomId, 'A11201');
    const decisions = await api(`${approved.route}/decisions`);
    assert.equal(decisions.body.count, 1);
    const history = await api(`${approved.route}/history`);
    assert.equal(history.status, 200);
    const auditEvents = history.body.items.map(item => item.eventType);
    for (const event of ['DISRUPTION_REPORTED', 'CONSTRAINT_SYNCED', 'INVESTIGATION_STARTED', 'RECOMMENDATIONS_READY', 'CASE_APPROVED', 'CASE_APPLIED', 'NOTIFICATION_SENT']) {
      assert.ok(auditEvents.includes(event), `Expected the actual Operations audit event ${event}.`);
    }
    passed('one authorized decision produces one test-double simulated move; replay duplicates neither receipt nor notifications');
    const approvalEvidence = { before, after: structuredClone(assignments), applicationCount,
      notificationCount: notifications.body.count, recipients: notifications.body.items.map(item => item.recipientId),
      auditEvents,
      explanationSource: 'manual test double; no AI service', applicationSource: 'owned in-memory Platform test double' };

    const rejected = await seed();
    const rejection = { ...decision(rejected.recommendations.body.plans[0]), decision: 'reject' };
    assert.equal((await api(`${rejected.route}/decision`, rejection, admin)).status, 200);
    assert.equal((await api(`${rejected.route}/apply`, {}, admin)).status, 409);
    assert.equal(applicationCount, 0); assert.deepEqual(assignments, fixture.sessions);
    assert.equal((await api('/operations/notifications', undefined, admin)).body.count, 0);
    passed('rejection makes no test-double move or applied notification');
    const rejectionEvidence = { before: structuredClone(fixture.sessions), after: structuredClone(assignments), applicationCount, notificationCount: 0 };

    // Start a new case after rejection to catch leaked decisions or notification keys.
    const retry = await seed();
    const retryPlan = retry.recommendations.body.plans[0];
    assert.equal((await api(retry.route + '/decision', decision(retryPlan), admin, headers)).status, 202);
    assert.equal((await api(retry.route + '/apply', {}, admin)).status, 200);
    assert.equal(applicationCount, 1);
    assert.deepEqual(assignments, approvalEvidence.after);
    assert.equal((await api('/operations/notifications', undefined, admin)).body.count, 3);
    passed('a fresh approval after rejection reproduces the same assignments and notifications');

    const stale = await seed();
    assert.equal((await api(`${stale.route}/decision`, { ...decision(stale.recommendations.body.plans[0]), scenarioRevision: 0 }, admin)).status, 409);
    assert.equal(applicationCount, 0); assert.deepEqual(assignments, fixture.sessions);
    passed('stale decision is rejected without a move');

    const empty = await seed('none');
    assert.equal(empty.recommendations.body.status, 'no_solution');
    assert.deepEqual(empty.recommendations.body.plans, []);
    assert.equal((await api(`${empty.route}/apply`, {}, admin)).status, 409);
    assert.equal(applicationCount, 0);
    passed('explicit no solution cannot be applied');

    const outage = await seed('outage');
    assert.equal(outage.recommendations.status, 503);
    assert.equal(outage.recommendations.body.code, 'AGENT_UNAVAILABLE');
    assert.equal((await api(outage.route)).body.status, 'investigating');
    assert.equal(applicationCount, 0);
    passed('provider failure is visible and does not become no solution');
    assert.deepEqual(fixture.referenceRecords, referenceBefore); assert.deepEqual(fixture.sessions, officialBefore);
    passed('synthetic reference and official baselines remain unchanged');
    return { provenance: 'Operations HTTP app with explicit in-memory storage and Agent/Platform test doubles', completeWorkflow: false,
      checks, approvalEvidence, rejectionEvidence, limitations: ['No deployed Platform apply, real AI explanation, shared login or durable database verification.',
        'Operations still includes the hardcoded G1-demo notification recipient; real group mapping belongs to #28.'] };
  } finally {
    server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); await storage.clear();
  }
}

if (require.main === module && process.argv[2] === '--worker') {
  let input = '';
  process.stdin.on('data', chunk => { input += chunk; });
  process.stdin.on('end', () => worker(JSON.parse(input)).then(value => process.stdout.write(JSON.stringify(value)))
    .catch(error => { process.stderr.write(error.message); process.exitCode = 1; }));
}
module.exports = { runOperationsCheck, createPreviewOperations: worker };

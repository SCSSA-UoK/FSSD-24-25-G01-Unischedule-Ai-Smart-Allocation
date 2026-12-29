const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const { startLiveContractPeers } = require('./support/live-contract-peers.cjs');
const { startLiveAllocationProcess } = require('./support/live-allocation-process.cjs');
const { createCandidateId } = require('../algorithms/candidate-id');

async function api(origin, path, body) {
  const response = await fetch(`${origin}${path}`, {
    method: body === undefined ? 'GET' : 'POST', signal: AbortSignal.timeout(6000), redirect: 'error',
    ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
  });
  return { status: response.status, headers: response.headers, body: await response.json() };
}

function sourceIsLive(result) {
  assert.equal(result.headers.get('x-allocation-data-source'), 'live');
  assert.equal(result.headers.get('x-allocation-demo-explicit'), 'false');
  assert.equal(result.headers.get('x-allocation-validation-configured'), 'true');
}

function failure(result, status, code) {
  assert.equal(result.status, status);
  assert.equal(result.body.code, code);
  assert.equal(result.body.traceId, result.headers.get('x-request-id'));
  assert.equal(result.body.candidates, undefined);
  assert.equal(result.body.rankedCandidates, undefined);
  assert.equal(result.body.validatedCandidates, undefined);
  sourceIsLive(result);
}

function submitted(peers, key, generated) {
  const input = peers.requestFor(key);
  return {
    scenarioId: input.scenarioId, scenarioRevision: input.scenarioRevision,
    affectedSessionId: input.affectedSessionId, allowedMoveCount: input.allowedMoveCount,
    facilitiesVersion: generated.facilitiesVersion,
    candidates: generated.candidates.map(({ candidateId, moves }) => ({ candidateId, moves })),
  };
}

function assertPortReleased(port) {
  return new Promise((resolve, reject) => {
    const listener = net.createServer();
    listener.once('error', reject);
    listener.listen(port, '127.0.0.1', () => listener.close((error) => error ? reject(error) : resolve()));
  });
}

test('a separate production Allocation process exercises owned live HTTP contracts without scheduling writes', { timeout: 30000 }, async (t) => {
  // Contract-only verification. #24/#25 and deployed team-service readiness are not
  // satisfied by these authenticated synthetic loopback peers.
  const peers = await startLiveContractPeers();
  let running;
  t.after(async () => {
    try { if (running) await running.close(); }
    finally { await peers.close(); }
    if (running) await assertPortReleased(running.port);
    await assertPortReleased(Number(new URL(peers.platformUrl).port));
    await assertPortReleased(Number(new URL(peers.facilitiesUrl).port));
  });
  const before = peers.snapshots();
  const denied = await fetch(`${peers.facilitiesUrl}/facilities/rooms`);
  assert.equal(denied.status, 401);
  await denied.arrayBuffer();
  const firstApplicationRequest = peers.requests.length;
  running = await startLiveAllocationProcess(peers);
  assert.match(running.output, /Live data mode/);
  let direct;
  let swap;

  await t.test('configured live catalogue and exact 60-student physical facts drive the direct proposal', async () => {
    const catalogue = await api(running.origin, '/allocation/scenarios');
    assert.equal(catalogue.status, 200);
    sourceIsLive(catalogue);
    assert.equal(catalogue.body.mode, 'live');
    assert.deepEqual(catalogue.body.scenarios.map((item) => item.scenarioId).sort(), Object.values(peers.scenarioIds).sort());
    const details = await api(running.origin, `/allocation/scenarios/${peers.scenarioIds.direct}`);
    assert.equal(details.status, 200);
    assert.equal(details.body.sessions[0].registeredStudents, 60);
    assert.deepEqual(details.body.sessions[0].requiredFacilities, ['projector']);
    const generated = await api(running.origin, '/allocation/candidates', peers.requestFor('direct'));
    assert.equal(generated.status, 200);
    sourceIsLive(generated);
    assert.equal(generated.headers.get('x-allocation-persistence'), 'disabled');
    assert.equal(generated.body.mode, 'live');
    assert.equal(generated.body.validationStatus, 'pending');
    assert.equal(generated.body.truncated, false);
    assert.deepEqual(generated.body.candidates.map((item) => item.moves[0].toRoomId), [peers.roomIds.free]);
    const checks = new Map(generated.body.roomChecks.map((item) => [item.roomId, item]));
    assert.ok(checks.get(peers.roomIds.small).reasons.some((reason) => reason.code === 'CAPACITY_EXCEEDED'));
    assert.ok(checks.get(peers.roomIds.hall).reasons.some((reason) => reason.code === 'ROOM_CLOSED'));
    assert.equal(checks.get(peers.roomIds.free).eligible, true);
    const repeat = await api(running.origin, '/allocation/candidates', peers.requestFor('direct'));
    assert.notEqual(repeat.body.runId, generated.body.runId);
    assert.deepEqual(repeat.body.candidates, generated.body.candidates);
    direct = generated.body;
  });

  await t.test('actual scoring and complete-plan assessment retain versions and reject controlled invalid/stale evidence', async () => {
    const payload = submitted(peers, 'direct', direct);
    const scored = await api(running.origin, '/allocation/score', payload);
    assert.equal(scored.status, 200);
    assert.equal(scored.body.mode, 'live');
    assert.equal(scored.body.rankedCandidates[0].cost, 1);
    assert.equal(scored.body.rankedCandidates[0].validationStatus, 'pending');
    for (const status of ['valid', 'invalid', 'stale']) {
      peers.state.validationStatus = status;
      const assessed = await api(running.origin, '/allocation/validate', payload);
      assert.equal(assessed.status, 200);
      assert.equal(assessed.body.validationSource, 'platform');
      assert.equal(assessed.body.validationStatus, status);
      assert.equal(assessed.body.rankedCandidates[0].validationEvidence.source, 'platform');
      assert.equal(assessed.body.validatedCandidates.length, status === 'valid' ? 1 : 0);
    }
    peers.state.validationStatus = 'valid';
    const firstProposal = peers.requests.find((item) => item.proposal).proposal;
    assert.deepEqual(firstProposal.moves, direct.candidates[0].moves);
    assert.equal(firstProposal.facilitiesVersion, before.facilities.facilitiesVersion);
  });

  await t.test('literal swap moves both original occupants atomically and the peer does not validate an incomplete plan', async () => {
    const noDirect = await api(running.origin, '/allocation/candidates', peers.requestFor('swap'));
    assert.equal(noDirect.status, 200);
    assert.deepEqual(noDirect.body.candidates, []);
    const generated = await api(running.origin, '/allocation/room-swaps', peers.requestFor('swap'));
    assert.equal(generated.status, 200);
    sourceIsLive(generated);
    assert.equal(generated.body.candidates.length, 1);
    const plan = generated.body.candidates[0];
    assert.equal(plan.kind, 'swap');
    assert.deepEqual(plan.moves.map((move) => [move.sessionId, move.fromRoomId, move.toRoomId]), [
      ['CONTRACT_SWAP_OTHER', peers.roomIds.free, peers.roomIds.hall],
      ['CONTRACT_SWAP_TARGET', peers.roomIds.hall, peers.roomIds.free],
    ]);
    const payload = submitted(peers, 'swap', generated.body);
    const scored = await api(running.origin, '/allocation/score', payload);
    assert.equal(scored.body.rankedCandidates[0].cost, 104);
    const valid = await api(running.origin, '/allocation/validate', payload);
    assert.equal(valid.status, 200);
    assert.equal(valid.body.validatedCandidates.length, 1);
    const incompleteMoves = [plan.moves.find((move) => move.sessionId === 'CONTRACT_SWAP_TARGET')];
    const incompleteProposal = {
      scenarioId: payload.scenarioId, scenarioRevision: payload.scenarioRevision,
      facilitiesVersion: payload.facilitiesVersion, moves: incompleteMoves,
      candidateId: createCandidateId({ snapshot: { ...payload } }, incompleteMoves),
    };
    const rejected = await fetch(`${peers.platformUrl}/api/scenarios/${payload.scenarioId}/validate`, {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${peers.credentials.platformToken}` },
      body: JSON.stringify(incompleteProposal),
    });
    assert.equal(rejected.status, 200);
    const evidence = await rejected.json();
    assert.equal(evidence.validationStatus, 'invalid');
    assert.ok(evidence.conflicts.some((conflict) => conflict.code === 'ROOM_OCCUPIED'));
    swap = generated.body;
  });

  await t.test('a complete empty live search remains distinct from provider failures', async () => {
    const result = await api(running.origin, '/allocation/candidates', peers.requestFor('noMatch'));
    assert.equal(result.status, 200);
    sourceIsLive(result);
    assert.equal(result.body.mode, 'live');
    assert.deepEqual(result.body.candidates, []);
    assert.equal(result.body.truncated, false);
    assert.ok(result.body.reasons.some((reason) => reason.includes('No eligible empty destination')));
  });

  await t.test('revision/facilities mismatch and fixture IDs fail without fallback or partial recommendations', async () => {
    const input = peers.requestFor('direct');
    peers.state.revision++;
    failure(await api(running.origin, '/allocation/candidates', input), 409, 'STALE_SCENARIO');
    peers.state.revision = input.scenarioRevision;
    peers.state.restrictionsVersion = 'contract-changed-version';
    failure(await api(running.origin, '/allocation/candidates', input), 409, 'STALE_FACILITIES');
    peers.state.restrictionsVersion = null;
    failure(await api(running.origin, '/allocation/score', { ...submitted(peers, 'direct', direct), facilitiesVersion: 'old-version' }),
      409, 'STALE_FACILITIES');
    failure(await api(running.origin, '/allocation/candidates', {
      ...input, scenarioId: 'scenario-direct-001', affectedSessionId: 'S007',
    }), 404, 'SCENARIO_NOT_FOUND');
    peers.state.onValidate = () => { peers.state.revision++; };
    failure(await api(running.origin, '/allocation/validate', submitted(peers, 'swap', swap)), 409, 'STALE_SCENARIO');
    peers.state.onValidate = null;
    peers.state.revision = input.scenarioRevision;
  });

  await t.test('provider HTTP/authentication errors and real socket disconnection stay explicit', async () => {
    peers.state.facilitiesHttpStatus = 503;
    failure(await api(running.origin, '/allocation/candidates', peers.requestFor('direct')), 503, 'DEPENDENCY_UNAVAILABLE');
    peers.state.facilitiesHttpStatus = 200;
    peers.state.platformHttpStatus = 401;
    const catalogue = await api(running.origin, '/allocation/scenarios');
    failure(catalogue, 503, 'DEPENDENCY_AUTH_FAILED');
    assert.equal(catalogue.body.scenarios, undefined);
    peers.state.platformHttpStatus = 200;
    peers.state.facilitiesDisconnected = true;
    failure(await api(running.origin, '/allocation/candidates', peers.requestFor('direct')), 503, 'DEPENDENCY_UNAVAILABLE');
    peers.state.facilitiesDisconnected = false;
    await peers.disconnectProvider('facilities');
    failure(await api(running.origin, '/allocation/candidates', peers.requestFor('direct')), 503, 'DEPENDENCY_UNAVAILABLE');
    assert.equal((await api(running.origin, '/health')).status, 200);
  });

  assert.deepEqual(peers.snapshots(), before, 'Search, scoring, validation and faults must not alter synthetic source schedules or room facts.');
  const applicationRequests = peers.requests.slice(firstApplicationRequest);
  assert.ok(applicationRequests.length > 0);
  assert.ok(applicationRequests.every((item) => item.authorized), 'Every admitted application read/assessment uses server-side test authentication.');
  assert.deepEqual(applicationRequests.filter((item) => item.method !== 'GET'
    && !(item.method === 'POST' && /^\/api\/scenarios\/contract-[A-Za-z0-9_-]+\/validate$/.test(item.path))), [],
  'No provider registration, booking, apply, move, delete or schedule mutation request is allowed.');
  for (const secret of Object.values(peers.credentials)) assert.equal(running.output.includes(secret), false);
});

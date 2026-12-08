const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { createApp } = require('../app');
const { loadFixture, createFixtureClients } = require('../clients/fixture-clients');

function assertError(response, status, code) {
  assert.equal(response.status, status);
  assert.equal(response.body.code, code);
  assert.equal(response.body.traceId, response.headers['x-request-id']);
  assert.equal(response.body.stack, undefined);
  assert.equal(response.body.candidates, undefined);
}

function scorePayload(fixture, candidates) {
  return {
    scenarioId: fixture.scenarioId, scenarioRevision: fixture.scenarioRevision,
    facilitiesVersion: fixture.facilitiesVersion, affectedSessionId: fixture.request.affectedSessionId,
    allowedMoveCount: fixture.request.allowedMoveCount,
    candidates: candidates.map(({ candidateId, moves }) => ({ candidateId, moves })),
  };
}

test('multiple room options provide two stable proposals ranked by measured spare-seat costs', async () => {
  const fixture = loadFixture('multiple-options');
  const original = structuredClone(fixture);
  const app = createApp();
  const first = await request(app).post('/allocation/candidates').send(fixture.request).expect(200);
  const second = await request(app).post('/allocation/candidates').send(fixture.request).expect(200);
  assert.equal(first.body.candidates.length, 2);
  assert.deepEqual(first.body.candidates.map((candidate) => candidate.moves[0].toRoomId), ['HALL_A', 'ROOM_ALT']);
  assert.deepEqual(second.body.candidates, first.body.candidates);
  assert.notEqual(second.body.runId, first.body.runId);
  const generatedBeforeScoring = structuredClone(first.body);
  const payload = scorePayload(fixture, first.body.candidates);
  const payloadBeforeScoring = structuredClone(payload);
  const ranked = await request(app).post('/allocation/score').send(payload).expect(200);
  assert.deepEqual(ranked.body.rankedCandidates.map((candidate) => [candidate.moves[0].toRoomId, candidate.cost]), [
    ['ROOM_ALT', 1], ['HALL_A', 2],
  ]);
  assert.deepEqual(ranked.body.rankedCandidates.map((candidate) => candidate.candidateId).sort(),
    first.body.candidates.map((candidate) => candidate.candidateId).sort());
  assert.ok(ranked.body.rankedCandidates.every((candidate) => candidate.validationStatus === 'pending'));
  assert.deepEqual(first.body, generatedBeforeScoring);
  assert.deepEqual(payload, payloadBeforeScoring);
  assert.deepEqual(fixture, original);
  const catalog = await request(app).get('/allocation/scenarios').expect(200);
  assert.equal(catalog.body.scenarios.find((scenario) => scenario.scenarioId === fixture.scenarioId).name,
    'Multiple room options');
});

test('the fixture-only multi-step route generates a chain which the score route rechecks', async () => {
  const fixture = loadFixture('two-displacement');
  const app = createApp();
  const generated = await request(app).post('/allocation/multi-step').send(fixture.request).expect(200);
  assert.equal(generated.headers['x-allocation-persistence'], 'disabled');
  assert.equal(generated.body.scope, 'bounded-multi-step');
  assert.equal(generated.body.mode, 'fixture');
  assert.equal(generated.body.validationStatus, 'pending');
  assert.equal(generated.body.truncated, false);
  assert.equal(generated.body.candidates.length, 1);
  assert.deepEqual(generated.body.candidates[0].moves, fixture.expected.proposal.moves);
  const scored = await request(app).post('/allocation/score')
    .send(scorePayload(fixture, generated.body.candidates)).expect(200);
  assert.equal(scored.body.rankedCandidates[0].cost, 203.5);
  assert.equal(scored.body.rankedCandidates[0].kind, 'chain');
  assert.equal(scored.body.rankedCandidates[0].validationStatus, 'pending');
  const catalog = await request(app).get('/allocation/scenarios').expect(200);
  assert.equal(catalog.body.scenarios.find((scenario) => scenario.scenarioId === fixture.scenarioId).name,
    'Two-displacement chain');
});

test('existing direct and single-displacement scopes stay narrow for the chain fixture', async () => {
  const fixture = loadFixture('two-displacement');
  const app = createApp();
  for (const [path, scope] of [
    ['/allocation/candidates', 'direct-only'], ['/allocation/room-swaps', 'single-displacement'],
  ]) {
    const response = await request(app).post(path).send(fixture.request).expect(200);
    assert.equal(response.body.scope, scope);
    assert.deepEqual(response.body.candidates, []);
    assert.equal(response.body.searchStats, undefined);
  }
  const unavailable = await request(app).post('/allocation/validate')
    .send(scorePayload(fixture, (await request(app).post('/allocation/multi-step').send(fixture.request)).body.candidates));
  assertError(unavailable, 503, 'PLATFORM_VALIDATION_UNAVAILABLE');
});

test('explicit mock validation sends all three moves and keeps reported validity pending', async () => {
  const fixture = loadFixture('two-displacement');
  const calls = [];
  const validatedAt = '2026-12-03T10:00:00+05:30';
  const app = createApp({
    validationClient: { source: 'fixture', async validateProposal(proposal) {
      calls.push(structuredClone(proposal));
      return {
        ...proposal, validationStatus: 'valid', validationReference: 'mock-chain-001', validatedAt, conflicts: [],
      };
    } },
    validationOptions: { now: () => Date.parse(validatedAt) },
  });
  const generated = await request(app).post('/allocation/multi-step').send(fixture.request).expect(200);
  const validated = await request(app).post('/allocation/validate')
    .send(scorePayload(fixture, generated.body.candidates)).expect(200);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].moves, fixture.expected.proposal.moves);
  assert.equal(validated.body.rankedCandidates[0].validationStatus, 'pending');
  assert.equal(validated.body.rankedCandidates[0].validationEvidence.source, 'fixture');
  assert.equal(validated.body.rankedCandidates[0].validationEvidence.reportedStatus, 'valid');
  assert.deepEqual(validated.body.validatedCandidates, []);
});

test('the route distinguishes complete bounded emptiness from search truncation', async () => {
  const fixture = loadFixture('two-displacement');
  const complete = await request(createApp()).post('/allocation/multi-step')
    .send({ ...fixture.request, allowedMoveCount: 1 }).expect(200);
  assert.deepEqual(complete.body.candidates, []);
  assert.equal(complete.body.truncated, false);
  const truncated = await request(createApp({ searchOptions: { maxStates: 1 } }))
    .post('/allocation/multi-step').send(fixture.request).expect(200);
  assert.equal(truncated.body.truncated, true);
  assert.equal(truncated.body.searchStats.maxStates, 1);
  assert.ok(truncated.body.reasons.some((reason) => reason.includes('state limit')));
});

test('request schemas, scenario versions and JSON transport errors remain explicit', async () => {
  const fixture = loadFixture('two-displacement');
  const app = createApp();
  for (const [patch, status, code] of [
    [{ extra: true }, 422, 'INVALID_INPUT'],
    [{ allowedMoveCount: -1 }, 422, 'INVALID_INPUT'],
    [{ scenarioRevision: 2 }, 409, 'STALE_SCENARIO'],
    [{ scenarioId: 'scenario-missing' }, 404, 'SCENARIO_NOT_FOUND'],
    [{ affectedSessionId: 'S999' }, 404, 'SESSION_NOT_FOUND'],
  ]) {
    assertError(await request(app).post('/allocation/multi-step').send({ ...fixture.request, ...patch }), status, code);
  }
  assertError(await request(app).post('/allocation/multi-step').send('plain text'), 415, 'UNSUPPORTED_MEDIA_TYPE');
  assertError(await request(app).post('/allocation/multi-step'), 415, 'UNSUPPORTED_MEDIA_TYPE');
  assertError(await request(app).post('/allocation/multi-step')
    .set('Content-Type', 'application/json').send('{'), 400, 'INVALID_JSON');
});

test('dependency errors are sanitized and non-responsive reads have a deadline', { timeout: 3000 }, async () => {
  const fixture = loadFixture('two-displacement');
  const unavailableClients = createFixtureClients({ fixture });
  unavailableClients.facilitiesClient.getRoomSnapshot = async () => { throw new Error('PRIVATE_MULTI_STEP_DATA'); };
  const failed = await request(createApp({ clients: unavailableClients }))
    .post('/allocation/multi-step').send(fixture.request);
  assertError(failed, 503, 'DEPENDENCY_UNAVAILABLE');
  assert.ok(!JSON.stringify(failed.body).includes('PRIVATE_MULTI_STEP_DATA'));
  const delayedClients = createFixtureClients({ fixture });
  delayedClients.platformClient.getScenarioSnapshot = () => new Promise(() => {});
  const delayed = await request(createApp({ clients: delayedClients, searchOptions: { dependencyTimeoutMs: 10 } }))
    .post('/allocation/multi-step').send(fixture.request).timeout({ deadline: 2000 });
  assertError(delayed, 504, 'DEPENDENCY_TIMEOUT');
});

test('successful and truncated multi-step runs retain their complete historical result', async () => {
  const fixture = loadFixture('two-displacement');
  for (const [searchOptions, expectedStatus] of [[{}, 'completed'], [{ maxStates: 1 }, 'truncated']]) {
    const records = new Map();
    const runStore = {
      async save(record) { records.set(record.runId, structuredClone(record)); },
      async findById(runId) { return records.get(runId); },
    };
    const app = createApp({ runStore, searchOptions });
    const generated = await request(app).post('/allocation/multi-step').send(fixture.request).expect(200);
    assert.equal(generated.headers['x-allocation-persistence'], 'enabled');
    assert.equal(generated.headers['x-allocation-run-id'], generated.body.runId);
    const stored = await request(app).get(generated.headers.location).expect(200);
    assert.equal(stored.body.operation, 'multi-step');
    assert.equal(stored.body.status, expectedStatus);
    assert.equal(stored.body.historical, true);
    assert.deepEqual(stored.body.request, fixture.request);
    assert.deepEqual(stored.body.response, generated.body);
    assert.deepEqual(stored.body.response.searchStats, generated.body.searchStats);
  }
});

test('repeat API searches preserve content identity without sharing mutable response objects', async () => {
  const fixture = loadFixture('two-displacement');
  const before = structuredClone(fixture);
  const app = createApp({ clients: createFixtureClients({ fixture }) });
  const first = await request(app).post('/allocation/multi-step').send(fixture.request).expect(200);
  first.body.candidates[0].moves[0].toRoomId = 'CHANGED_ONLY_IN_CALLER';
  const second = await request(app).post('/allocation/multi-step').send(fixture.request).expect(200);
  assert.notEqual(first.body.runId, second.body.runId);
  assert.equal(first.body.candidates[0].candidateId, second.body.candidates[0].candidateId);
  assert.deepEqual(second.body.candidates[0].moves, fixture.expected.proposal.moves);
  assert.deepEqual(fixture, before);
});

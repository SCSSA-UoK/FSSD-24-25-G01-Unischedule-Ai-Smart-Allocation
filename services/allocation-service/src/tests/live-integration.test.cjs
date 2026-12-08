const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
const request = require('supertest');
const { createApp } = require('../app');
const { startServer } = require('../server');
const { loadFixture, createFixtureClients } = require('../clients/fixture-clients');
const { PlatformSnapshotClient, FacilitiesSnapshotClient, isLiveInputClients } = require('../clients/live-input-clients');
const { PlatformValidationClient } = require('../clients/platform-validation-client');
const { prepareAllocationInput } = require('../services/prepare-allocation-input');
const { getScenarioCatalog, getScenarioDetails } = require('../services/scenario-catalog');
const { generateDirectCandidates } = require('../services/generate-direct-candidates');
const { generateRoomSwaps } = require('../services/generate-room-swaps');
const { validateCandidates } = require('../services/validate-candidates');

// These owned loopback peers exercise the proposed HTTP contract using fictional input.
// They are not the deployed Platform/Facilities services or evidence of their readiness.
const TEST_TOKEN = 'owned-loopback-contract-token';

async function listen(t, handler) {
  const server = http.createServer((incoming, response) => {
    Promise.resolve(handler(incoming, response)).catch(() => {
      if (!response.headersSent) response.writeHead(500, { 'content-type': 'application/json' });
      response.end('{}');
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  });
  return `http://127.0.0.1:${server.address().port}`;
}

function json(response, body, status = 200) {
  response.writeHead(status, { 'content-type': 'application/json' });
  response.end(JSON.stringify(body));
}

async function createPeers(t, fixtureName = 'single-relocation') {
  const fixture = loadFixture(fixtureName);
  const state = {
    revision: fixture.scenarioRevision, facilitiesVersion: fixture.facilitiesVersion,
    validationStatus: 'valid', validationHttpStatus: 200, snapshotHttpStatus: 200,
    validatedAt: () => new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
    validationCalls: [], inputCalls: [], statuses: new Map(), onValidate: null, stallFreshness: false,
  };
  const platformData = () => ({
    mode: 'live', scenarioId: fixture.scenarioId, scenarioRevision: state.revision,
    timezone: fixture.timezone, constraints: structuredClone(fixture.constraints), sessions: structuredClone(fixture.sessions),
  });
  const platformOrigin = await listen(t, async (incoming, response) => {
    assert.equal(incoming.headers.authorization, `Bearer ${TEST_TOKEN}`);
    if (incoming.method === 'GET') state.inputCalls.push(incoming.url);
    if (incoming.method === 'GET' && incoming.url === '/api/scenarios') {
      if (state.snapshotHttpStatus !== 200) return json(response, {}, state.snapshotHttpStatus);
      return json(response, { mode: 'live', scenarios: [{
        scenarioId: fixture.scenarioId, name: 'Owned loopback contract scenario', affectedSessionId: fixture.request.affectedSessionId,
      }] });
    }
    if (incoming.method === 'GET' && incoming.url === `/api/scenarios/${fixture.scenarioId}/sessions`) {
      if (state.stallFreshness) {
        response.writeHead(200, { 'content-type': 'application/json' });
        response.write('{');
        return;
      }
      return json(response, state.snapshotHttpStatus === 200 ? platformData() : {}, state.snapshotHttpStatus);
    }
    if (incoming.method === 'POST' && incoming.url === `/api/scenarios/${fixture.scenarioId}/validate`) {
      let body = '';
      for await (const chunk of incoming) body += chunk.toString();
      const proposal = JSON.parse(body);
      state.validationCalls.push(structuredClone(proposal));
      if (state.validationHttpStatus !== 200) return json(response, {}, state.validationHttpStatus);
      const status = state.statuses.get(proposal.candidateId) ?? state.validationStatus;
      const evidence = {
        ...proposal, validationStatus: status,
        validationReference: `owned-validation-${state.validationCalls.length}`,
        validatedAt: state.validatedAt(),
        conflicts: status === 'invalid' ? [{
          code: 'LECTURER_UNAVAILABLE', message: 'Owned contract peer reports a lecturer conflict.',
          sessionIds: proposal.moves.map((move) => move.sessionId),
        }] : [],
      };
      state.onValidate?.(evidence);
      return json(response, evidence);
    }
    return json(response, {}, 404);
  });
  const facilitiesOrigin = await listen(t, (incoming, response) => {
    assert.equal(incoming.headers.authorization, `Bearer ${TEST_TOKEN}`);
    state.inputCalls.push(incoming.url);
    if (incoming.url === '/facilities/rooms') return json(response, {
      mode: 'live', facilitiesVersion: state.facilitiesVersion, rooms: fixture.rooms,
    });
    if (incoming.url === '/facilities/restrictions') return json(response, {
      mode: 'live', facilitiesVersion: state.facilitiesVersion, restrictions: fixture.restrictions,
    });
    return json(response, {}, 404);
  });
  const clients = {
    platformClient: new PlatformSnapshotClient({ baseUrl: platformOrigin, serviceToken: TEST_TOKEN, timeoutMs: 1000 }),
    facilitiesClient: new FacilitiesSnapshotClient({ baseUrl: facilitiesOrigin, serviceToken: TEST_TOKEN, timeoutMs: 1000 }),
  };
  const validationClient = new PlatformValidationClient({ baseUrl: platformOrigin, serviceToken: TEST_TOKEN, timeoutMs: 1000 });
  return { fixture, state, clients, validationClient, platformOrigin, facilitiesOrigin, platformData };
}

function validationRequest(fixture, generated) {
  return {
    scenarioId: generated.scenarioId, scenarioRevision: generated.scenarioRevision,
    facilitiesVersion: generated.facilitiesVersion, affectedSessionId: fixture.request.affectedSessionId,
    allowedMoveCount: fixture.request.allowedMoveCount,
    candidates: generated.candidates.map((candidate) => ({ candidateId: candidate.candidateId, moves: candidate.moves })),
  };
}

test('fixture defaults and fixture-client provenance remain unchanged when live mode exists', async () => {
  const fixture = loadFixture('direct-room');
  assert.throws(() => createFixtureClients({ fixture: { ...fixture, mode: 'live' } }), { status: 422, code: 'INVALID_INPUT' });
  const generated = await request(createApp()).post('/allocation/candidates').send(fixture.request).expect(200);
  assert.equal(generated.body.mode, 'fixture');
  assert.equal(generated.body.validationStatus, 'pending');
  const unavailable = await request(createApp()).post('/allocation/validate')
    .send(validationRequest(fixture, generated.body)).expect(503);
  assert.equal(unavailable.body.code, 'PLATFORM_VALIDATION_UNAVAILABLE');
});

test('mixed scenario/facilities source modes fail before a candidate or summary is produced', async () => {
  const fixture = loadFixture('single-relocation');
  const fixtureClients = createFixtureClients({ fixture });
  const clients = {
    ...fixtureClients,
    platformClient: { async getScenarioSnapshot(id) {
      return { ...await fixtureClients.platformClient.getScenarioSnapshot(id), mode: 'live' };
    } },
  };
  await assert.rejects(prepareAllocationInput(fixture.request, clients), { status: 422, code: 'INVALID_SNAPSHOT' });
  await assert.rejects(getScenarioDetails(fixture.scenarioId, clients), { status: 422, code: 'INVALID_SNAPSHOT' });
});

test('actual HTTP input clients drive live catalog, dated details and pending generation', async (t) => {
  const { fixture, state, clients, validationClient } = await createPeers(t);
  assert.equal(isLiveInputClients(clients), true);
  const app = createApp({ clients, validationClient });
  const catalog = await request(app).get('/allocation/scenarios').expect(200);
  assert.equal(catalog.body.mode, 'live');
  assert.equal(catalog.body.scenarios.length, 1);
  assert.equal(catalog.body.scenarios[0].scenarioId, fixture.scenarioId);
  const details = await request(app).get(`/allocation/scenarios/${fixture.scenarioId}`).expect(200);
  assert.equal(details.body.mode, 'live');
  assert.deepEqual(details.body.sessions, fixture.sessions);
  assert.equal(details.headers['cache-control'], 'no-store');
  const generated = await request(app).post('/allocation/room-swaps').send(fixture.request).expect(200);
  assert.equal(generated.body.mode, 'live');
  assert.equal(generated.body.validationStatus, 'pending');
  assert.equal(generated.body.candidates[0].moves.length, 2);
  assert.equal(generated.body.candidates[0].validationStatus, 'pending');
  assert.equal(state.validationCalls.length, 0);
  assert.ok(state.inputCalls.includes('/api/scenarios'));
});

test('fresh identity-bound Platform evidence can validate a whole plan from actual live clients', async (t) => {
  const { fixture, state, clients, validationClient } = await createPeers(t);
  const generated = await generateRoomSwaps(fixture.request, clients);
  const response = await request(createApp({ clients, validationClient })).post('/allocation/validate')
    .send(validationRequest(fixture, generated)).expect(200);
  assert.equal(response.body.mode, 'live');
  assert.equal(response.body.validationSource, 'platform');
  assert.equal(response.body.validationStatus, 'valid');
  assert.equal(response.body.validatedCandidates.length, 1);
  const assessed = response.body.rankedCandidates[0];
  assert.equal(assessed.validationStatus, 'valid');
  assert.equal(assessed.validationEvidence.source, 'platform');
  assert.equal(assessed.cost, 103);
  assert.deepEqual(state.validationCalls[0].moves, generated.candidates[0].moves);
  assert.deepEqual(response.body.validatedCandidates[0], assessed);
  assert.equal(state.validationCalls.length, 1);
});

test('real validator authentication failures stay explicit and cannot produce partial recommendations', async (t) => {
  const { fixture, state, clients, validationClient } = await createPeers(t);
  const generated = await generateRoomSwaps(fixture.request, clients);
  const input = validationRequest(fixture, generated);
  for (const status of [401, 403]) {
    state.validationHttpStatus = status;
    const result = await request(createApp({ clients, validationClient })).post('/allocation/validate').send(input).expect(503);
    assert.equal(result.body.code, 'PLATFORM_AUTH_FAILED');
    assert.equal(result.body.traceId, result.headers['x-request-id']);
    assert.equal(result.body.validatedCandidates, undefined);
    assert.doesNotMatch(JSON.stringify(result.body), /owned-loopback-contract-token/);
  }
});

test('live labels on injected objects or fixture inputs cannot authorize a real validation call', async (t) => {
  const { fixture, state, clients, validationClient } = await createPeers(t);
  const generated = await generateRoomSwaps(fixture.request, clients);
  const input = validationRequest(fixture, generated);
  const fixtureClients = createFixtureClients({ fixture });
  const relabeled = {
    platformClient: { async getScenarioSnapshot(id) { return { ...await fixtureClients.platformClient.getScenarioSnapshot(id), mode: 'live' }; } },
    facilitiesClient: { async getRoomSnapshot() { return { ...await fixtureClients.facilitiesClient.getRoomSnapshot(), mode: 'live' }; } },
  };
  for (const invalidSource of [fixtureClients, relabeled]) {
    await assert.rejects(validateCandidates(input, invalidSource, validationClient), { status: 503, code: 'LIVE_INPUTS_REQUIRED' });
  }
  assert.equal(state.validationCalls.length, 0);
});

test('input snapshots and validation must come from the same Platform origin', async (t) => {
  const { fixture, state, clients, facilitiesOrigin } = await createPeers(t);
  const generated = await generateRoomSwaps(fixture.request, clients);
  const otherValidator = new PlatformValidationClient({ baseUrl: facilitiesOrigin, serviceToken: TEST_TOKEN });
  await assert.rejects(validateCandidates(validationRequest(fixture, generated), clients, otherValidator), {
    status: 503, code: 'PLATFORM_ORIGIN_MISMATCH',
  });
  assert.equal(state.validationCalls.length, 0);
});

test('a mixed valid/invalid live batch stays pending overall and recommends only its fresh valid member', async (t) => {
  const { fixture, state, clients, validationClient } = await createPeers(t, 'multiple-options');
  const generated = await generateDirectCandidates(fixture.request, clients);
  assert.equal(generated.candidates.length, 2);
  state.statuses.set(generated.candidates[0].candidateId, 'invalid');
  const result = await validateCandidates(validationRequest(fixture, generated), clients, validationClient);
  assert.equal(result.validationStatus, 'pending');
  assert.equal(result.validatedCandidates.length, 1);
  assert.equal(result.validatedCandidates[0].candidateId, generated.candidates[1].candidateId);
  assert.ok(result.rankedCandidates.some((candidate) => candidate.validationStatus === 'invalid'));
});

test('reported invalid/stale and expired/future evidence cannot enter the live validated list', async (t) => {
  const { fixture, state, clients, validationClient } = await createPeers(t);
  const generated = await generateRoomSwaps(fixture.request, clients);
  const input = validationRequest(fixture, generated);
  for (const expected of ['invalid', 'stale']) {
    state.validationStatus = expected;
    const result = await validateCandidates(input, clients, validationClient);
    assert.equal(result.validationStatus, expected);
    assert.equal(result.validatedCandidates.length, 0);
  }
  state.validationStatus = 'valid';
  for (const delta of [-61000, 6000]) {
    state.validatedAt = () => new Date(Date.now() + delta).toISOString().replace(/\.\d{3}Z$/, 'Z');
    const result = await validateCandidates(input, clients, validationClient);
    assert.equal(result.validationStatus, 'stale');
    assert.equal(result.validatedCandidates.length, 0);
    assert.equal(result.rankedCandidates[0].validationEvidence.reportedStatus, 'valid');
  }
});

test('live source revision/facilities changes during validation reject the complete batch on final reread', async (t) => {
  const { fixture, state, clients, validationClient } = await createPeers(t);
  const generated = await generateRoomSwaps(fixture.request, clients);
  const input = validationRequest(fixture, generated);
  state.onValidate = () => { state.revision++; };
  await assert.rejects(validateCandidates(input, clients, validationClient), { status: 409, code: 'STALE_SCENARIO' });
  state.revision = fixture.scenarioRevision;
  state.onValidate = () => { state.facilitiesVersion = 'changed-version'; };
  await assert.rejects(validateCandidates(input, clients, validationClient), { status: 409, code: 'STALE_FACILITIES' });
});

test('live catalog errors and timeouts never fall back to the fictional catalog', async (t) => {
  const { state, clients } = await createPeers(t);
  state.snapshotHttpStatus = 401;
  const response = await request(createApp({ clients })).get('/allocation/scenarios').expect(503);
  assert.equal(response.body.code, 'DEPENDENCY_AUTH_FAILED');
  assert.equal(response.body.scenarios, undefined);
  await assert.rejects(getScenarioCatalog({ platformClient: { getScenarioCatalog: () => new Promise(() => {}) } }, {
    dependencyTimeoutMs: 5,
  }), { status: 504, code: 'DEPENDENCY_TIMEOUT' });
});

test('a fixture validator cannot assess live input transport or create a mixed-provenance response', async (t) => {
  const { fixture, clients } = await createPeers(t);
  const generated = await generateRoomSwaps(fixture.request, clients);
  let calls = 0;
  await assert.rejects(validateCandidates(validationRequest(fixture, generated), clients, {
    source: 'fixture', async validateProposal(proposal) { calls++; return {
      ...proposal, validationStatus: 'valid', validationReference: 'explicit-test-evidence',
      validatedAt: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'), conflicts: [],
    }; },
  }), { status: 503, code: 'PLATFORM_VALIDATION_UNAVAILABLE' });
  assert.equal(calls, 0);
});

test('batch expiry aborts the actual live transports during the final freshness reread', { timeout: 2000 }, async (t) => {
  const { fixture, state, clients, validationClient } = await createPeers(t);
  const generated = await generateRoomSwaps(fixture.request, clients);
  let platformSignal;
  let facilitiesSignal;
  const readPlatform = clients.platformClient.getScenarioSnapshot.bind(clients.platformClient);
  const readFacilities = clients.facilitiesClient.getRoomSnapshot.bind(clients.facilitiesClient);
  t.mock.method(clients.platformClient, 'getScenarioSnapshot', (id, options) => {
    if (state.stallFreshness) platformSignal = options?.signal;
    return readPlatform(id, options);
  });
  t.mock.method(clients.facilitiesClient, 'getRoomSnapshot', (options) => {
    if (state.stallFreshness) facilitiesSignal = options?.signal;
    return readFacilities(options);
  });
  state.onValidate = () => { state.stallFreshness = true; };
  await assert.rejects(validateCandidates(validationRequest(fixture, generated), clients, validationClient, {
    timeoutMs: 100,
  }), { status: 504, code: 'PLATFORM_VALIDATION_TIMEOUT' });
  assert.ok(platformSignal instanceof AbortSignal);
  assert.equal(facilitiesSignal, platformSignal);
  assert.equal(platformSignal.aborted, true);
});

test('startup uses the configured live deadline for reads, search and validation preparation without clipping it to five seconds', async (t) => {
  const { fixture, platformOrigin, facilitiesOrigin } = await createPeers(t);
  const listener = net.createServer().listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const port = listener.address().port;
  await new Promise((resolve) => listener.close(resolve));
  const logs = [];
  t.mock.method(console, 'log', (line) => logs.push(line));
  const scheduled = [];
  const originalSetTimeout = global.setTimeout;
  t.mock.method(global, 'setTimeout', (callback, milliseconds, ...args) => {
    scheduled.push(milliseconds);
    return originalSetTimeout(callback, milliseconds, ...args);
  });
  const previousInt = new Set(process.listeners('SIGINT'));
  const previousTerm = new Set(process.listeners('SIGTERM'));
  const server = await startServer({
    envFile: path.join(__dirname, `.missing-live-contract-${randomUUID()}.env`),
    env: {
      ALLOCATION_PORT: String(port), ALLOCATION_DATA_SOURCE: 'live', ALLOCATION_PERSISTENCE: 'disabled',
      ALLOCATION_DEPENDENCY_TIMEOUT_MS: '7000',
      PLATFORM_BASE_URL: platformOrigin, PLATFORM_SERVICE_TOKEN: TEST_TOKEN,
      FACILITIES_BASE_URL: facilitiesOrigin, FACILITIES_SERVICE_TOKEN: TEST_TOKEN,
      PLATFORM_VALIDATION_BASE_URL: platformOrigin, PLATFORM_VALIDATION_TOKEN: TEST_TOKEN,
    },
  });
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    for (const listener of process.listeners('SIGINT')) if (!previousInt.has(listener)) process.removeListener('SIGINT', listener);
    for (const listener of process.listeners('SIGTERM')) if (!previousTerm.has(listener)) process.removeListener('SIGTERM', listener);
  });
  if (!server.listening) await once(server, 'listening');
  const response = await fetch(`http://127.0.0.1:${port}/allocation/scenarios`);
  const body = await response.json();
  assert.equal(body.mode, 'live');
  assert.equal(body.scenarios[0].scenarioId, fixture.scenarioId);
  scheduled.length = 0;
  const summaryResponse = await fetch(`http://127.0.0.1:${port}/allocation/scenarios/${fixture.scenarioId}`);
  assert.equal(summaryResponse.status, 200);
  await summaryResponse.json();
  // Three live HTTP reads and the outer preparation deadline must all use 7000.
  assert.equal(scheduled.filter((value) => value === 7000).length, 4);
  scheduled.length = 0;
  const generatedResponse = await fetch(`http://127.0.0.1:${port}/allocation/room-swaps`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(fixture.request),
  });
  const generated = await generatedResponse.json();
  assert.equal(generatedResponse.status, 200);
  assert.equal(scheduled.filter((value) => value === 7000).length, 4);
  scheduled.length = 0;
  const validatedResponse = await fetch(`http://127.0.0.1:${port}/allocation/validate`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify(validationRequest(fixture, generated)),
  });
  const validated = await validatedResponse.json();
  assert.equal(validatedResponse.status, 200);
  assert.equal(validated.validationStatus, 'valid');
  // Validation prepares the input once and rereads it once after evidence arrives.
  assert.equal(scheduled.filter((value) => value === 7000).length, 8);
  assert.ok(logs.some((line) => line.includes('Live data mode.')));
  assert.ok(logs.every((line) => !line.includes(TEST_TOKEN)));
});

test('startup rejects mismatched Platform origins before opening storage or listening', async () => {
  await assert.rejects(startServer({
    envFile: path.join(__dirname, `.missing-live-contract-${randomUUID()}.env`),
    env: {
      ALLOCATION_DATA_SOURCE: 'live', ALLOCATION_PERSISTENCE: 'disabled',
      PLATFORM_BASE_URL: 'http://127.0.0.1:41001', PLATFORM_SERVICE_TOKEN: TEST_TOKEN,
      FACILITIES_BASE_URL: 'http://127.0.0.1:41002', FACILITIES_SERVICE_TOKEN: TEST_TOKEN,
      PLATFORM_VALIDATION_BASE_URL: 'http://127.0.0.1:41003', PLATFORM_VALIDATION_TOKEN: TEST_TOKEN,
    },
  }), /Platform input and validation origins must match/);
});

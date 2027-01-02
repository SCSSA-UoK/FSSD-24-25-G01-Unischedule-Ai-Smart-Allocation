const assert = require('node:assert/strict');
const http = require('node:http');
const { facilitiesSource, publicationFor } = require('./facilities-check.cjs');
const { createFixture } = require('./fixture.cjs');
const { createApp } = require('../../services/allocation-service/src/app');
const { createInputClientsFromEnv } = require('../../services/allocation-service/src/clients/live-input-clients');
const { PlatformValidationClient } = require('../../services/allocation-service/src/clients/platform-validation-client');
const { prepareAllocationInput } = require('../../services/allocation-service/src/services/prepare-allocation-input');
const { rankCandidates } = require('../../services/allocation-service/src/algorithms/candidate-scoring');
const { intervalsOverlap } = require('../../services/allocation-service/src/algorithms/interval-overlap');
const { evaluateRoomChecks } = require('../../services/allocation-service/src/algorithms/room-checks');

// Public, test-only tokens. No process environment, .env file or database is read.
const platformToken = 'synthetic-outage-platform-test-token';
const facilitiesToken = 'synthetic-outage-facilities-test-token';

function json(response, body, status = 200) {
  response.writeHead(status, { 'content-type': 'application/json' });
  response.end(JSON.stringify(body));
}

async function listen(handler) {
  const server = http.createServer((request, response) => {
    Promise.resolve(handler(request, response)).catch(() => {
      if (!response.headersSent) json(response, { code: 'SYNTHETIC_PEER_FAILURE' }, 500);
      else response.end();
    });
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  return { origin: `http://127.0.0.1:${server.address().port}`, async close() {
    if (!server.listening) return;
    server.closeAllConnections();
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  } };
}

async function api(origin, path, body) {
  const response = await fetch(`${origin}${path}`, {
    method: body === undefined ? 'GET' : 'POST', signal: AbortSignal.timeout(4000), redirect: 'error',
    ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
  });
  return { status: response.status, body: await response.json() };
}

function proposal(fixture, generated) {
  return { ...fixture.request, facilitiesVersion: generated.facilitiesVersion,
    candidates: generated.candidates.map(({ candidateId, moves }) => ({ candidateId, moves })) };
}

async function runRound(round, provider, preview) {
  const fixtures = Object.fromEntries(['direct', 'relocation', 'no-match'].map(key => [key, createFixture(key)]));
  let before;
  const state = { variant: 'direct', revision: 1, rejectAssessment: false, disconnected: false };
  const requests = [];
  const servers = [];
  const fixture = () => fixtures[state.variant];
  const snapshot = () => ({ mode: 'live', scenarioId: fixture().scenarioId, scenarioRevision: state.revision,
    timezone: fixture().timezone, constraints: fixture().constraints, sessions: fixture().sessions });
  const physical = () => ({ mode: 'live', facilitiesVersion: fixture().facilitiesVersion,
    rooms: fixture().rooms, restrictions: fixture().restrictions });
  try {
    const platform = await listen(async (request, response) => {
      const authorized = request.headers.authorization === `Bearer ${platformToken}`;
      requests.push({ provider: 'synthetic-platform', method: request.method, path: request.url, authorized });
      if (!authorized) return json(response, {}, 401);
      if (request.method === 'GET' && request.url === '/api/scenarios') return json(response, {
        mode: 'live', scenarios: [{ scenarioId: fixture().scenarioId, name: 'Synthetic TEST-CS-301 (Platform test double)', affectedSessionId: 'OUTAGE_TARGET' }],
      });
      if (request.method === 'GET' && request.url === `/api/scenarios/${fixture().scenarioId}/sessions`) return json(response, snapshot());
      if (request.method === 'POST' && request.url === `/api/scenarios/${fixture().scenarioId}/validate`) {
        let body = '';
        for await (const chunk of request) { body += chunk; if (body.length > 100000) return json(response, {}, 413); }
        const submitted = JSON.parse(body);
        let valid = !state.rejectAssessment;
        try {
          const input = await prepareAllocationInput({ ...fixture().request, scenarioRevision: state.revision }, {
            platformClient: { getScenarioSnapshot: async () => snapshot() }, facilitiesClient: { getRoomSnapshot: async () => physical() },
          });
          assert.equal(submitted.scenarioRevision, state.revision);
          assert.equal(submitted.facilitiesVersion, fixture().facilitiesVersion);
          rankCandidates(input, [submitted]);
        } catch { valid = false; }
        return json(response, { ...submitted, validationStatus: valid ? 'valid' : 'invalid',
          validationReference: `synthetic-outage-assessment-${round}`, validatedAt: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
          conflicts: valid ? [] : [{ code: 'SYNTHETIC_REJECTION', message: 'Owned test peer rejected the proposal.', sessionIds: ['OUTAGE_TARGET'] }],
        });
      }
      return json(response, {}, 404);
    });
    servers.push(platform);
    const publisher = provider.createApp({ serviceToken: facilitiesToken, db: {
      collection(name) {
        assert.equal(name, 'allocation_publications');
        return { async findOne(query) {
          assert.deepEqual(query, { _id: 'current' });
          return publicationFor(fixture());
        } };
      },
    } });
    const facilities = await listen((request, response) => {
      const authorized = request.headers.authorization === `Bearer ${facilitiesToken}`;
      requests.push({ provider: 'facilities-source', method: request.method, path: request.url, authorized });
      if (state.disconnected) { request.socket.destroy(); return; }
      return publisher(request, response);
    });
    servers.push(facilities);
    const clients = createInputClientsFromEnv({ ALLOCATION_DATA_SOURCE: 'live',
      PLATFORM_BASE_URL: platform.origin, PLATFORM_SERVICE_TOKEN: platformToken,
      FACILITIES_BASE_URL: facilities.origin, FACILITIES_SERVICE_TOKEN: facilitiesToken,
      ALLOCATION_DEPENDENCY_TIMEOUT_MS: '1000' });
    for (const variant of Object.keys(fixtures)) {
      state.variant = variant;
      fixture().facilitiesVersion = (await clients.facilitiesClient.getRoomSnapshot()).facilitiesVersion;
    }
    state.variant = 'direct';
    before = structuredClone(fixtures);
    const validationClient = new PlatformValidationClient({ baseUrl: platform.origin, serviceToken: platformToken, timeoutMs: 1000 });
    const allocation = await listen(createApp({ clients, validationClient }));
    servers.push(allocation);
    const call = (path, body) => api(allocation.origin, `/allocation/${path}`, body);
    const catalogue = await call('scenarios');
    assert.equal(catalogue.status, 200); assert.equal(catalogue.body.mode, 'live');
    const details = await call(`scenarios/${fixture().scenarioId}`);
    assert.equal(details.status, 200); assert.equal(details.body.sessions[0].registeredStudents, 60);
    const closure = fixture().restrictions[0];
    const affectedSessionIds = details.body.sessions
      .filter(session => session.roomId === closure.roomId && intervalsOverlap(session, closure))
      .map(session => session.sessionId);
    assert.deepEqual(affectedSessionIds, [fixture().request.affectedSessionId]);
    assert.equal(details.body.sessions.length, 2);
    const direct = await call('candidates', fixture().request);
    assert.equal(direct.status, 200); assert.equal(direct.body.mode, 'live');
    assert.equal(direct.body.validationStatus, 'pending');
    assert.deepEqual(direct.body.candidates.map(candidate => candidate.moves[0].toRoomId), ['A11201']);
    assert.ok(direct.body.roomChecks.find(room => room.roomId === 'A7308').reasons.some(reason => reason.code === 'CAPACITY_EXCEEDED'));
    // The destination API omits the original room, so inspect its actual closure separately.
    const currentRoom = evaluateRoomChecks(fixture().rooms[0], fixture().sessions[0], fixture());
    assert.equal(currentRoom.eligible, false);
    assert.ok(currentRoom.reasons.some(reason => reason.code === 'ROOM_CLOSED'));
    assert.ok(direct.body.candidates.every(candidate => candidate.moves.every(move => move.toRoomId !== 'A7406')));
    const selectedProposal = proposal(fixture(), direct.body);
    const scored = await call('score', selectedProposal);
    assert.equal(scored.status, 200); assert.equal(scored.body.rankedCandidates[0].cost, 12);
    const assessed = await call('validate', selectedProposal);
    assert.equal(assessed.status, 200); assert.equal(assessed.body.validationStatus, 'valid');
    state.rejectAssessment = true;
    const rejected = await call('validate', selectedProposal);
    assert.equal(rejected.status, 200); assert.equal(rejected.body.validationStatus, 'invalid');
    assert.deepEqual(rejected.body.validatedCandidates, []);
    state.rejectAssessment = false;
    const repeated = await call('candidates', fixture().request);
    assert.deepEqual(repeated.body.candidates, direct.body.candidates);

    state.variant = 'relocation';
    const noDirect = await call('candidates', fixture().request);
    assert.equal(noDirect.status, 200); assert.deepEqual(noDirect.body.candidates, []);
    const relocated = await call('room-swaps', fixture().request);
    assert.equal(relocated.status, 200); assert.equal(relocated.body.candidates[0].moves.length, 2);
    assert.deepEqual(relocated.body.candidates[0].moves.map(move => [move.sessionId, move.toRoomId]), [
      ['OUTAGE_SMALL_CLASS', 'A7308'], ['OUTAGE_TARGET', 'A11201'],
    ]);
    const relocationAssessment = await call('validate', proposal(fixture(), relocated.body));
    assert.equal(relocationAssessment.status, 200); assert.equal(relocationAssessment.body.validatedCandidates.length, 1);

    state.variant = 'no-match';
    const noMatch = await call('candidates', fixture().request);
    assert.equal(noMatch.status, 200); assert.deepEqual(noMatch.body.candidates, []);
    assert.equal(noMatch.body.truncated, false);
    state.variant = 'direct'; state.revision = 2;
    const stale = await call('candidates', fixture().request);
    assert.equal(stale.status, 409); assert.equal(stale.body.code, 'STALE_SCENARIO');
    state.revision = 1; state.disconnected = true;
    const disconnected = await call('candidates', fixture().request);
    assert.equal(disconnected.status, 503); assert.equal(disconnected.body.code, 'DEPENDENCY_UNAVAILABLE');
    assert.equal(disconnected.body.candidates, undefined);
    state.disconnected = false;
    assert.deepEqual(fixtures, before, 'Allocation must not change any synthetic scenario, room, restriction or reference records.');
    assert.ok(requests.every(request => request.authorized));
    assert.ok(requests.every(request => request.method === 'GET' || request.method === 'POST' && request.path.endsWith('/validate')));
    const result = { round, affectedSessionIds, roomChecks: direct.body.roomChecks, before, after: structuredClone(fixtures), proposal: selectedProposal,
      rankedCandidate: scored.body.rankedCandidates[0],
      syntheticAssessment: { source: 'owned synthetic Platform peer', status: assessed.body.validationStatus,
        candidate: assessed.body.validatedCandidates[0] },
      relocationProposal: proposal(fixtures.relocation, relocated.body), requests,
      checks: { direct: 'passed', capacityExclusion: 'passed', closureExclusion: 'passed', scoring: 'passed',
        syntheticAssessment: 'passed', syntheticRejection: 'passed', twoMoveRelocation: 'passed', noMatch: 'passed',
        staleRevision: 'passed', disconnectedProvider: 'passed', deterministicSearch: 'passed', sourcesUnchanged: 'passed' },
    };
    if (preview) {
      async function reassess() {
        const search = await call('candidates', fixture().request);
        assert.equal(search.status, 200);
        const current = proposal(fixture(), search.body);
        assert.deepEqual(current, result.proposal);
        const ranking = await call('score', current);
        assert.equal(ranking.status, 200);
        const response = await call('validate', current);
        assert.equal(response.status, 200);
        assert.equal(response.body.validationStatus, 'valid');
        const winner = response.body.validatedCandidates.find(item =>
          item.candidateId === ranking.body.rankedCandidates[0].candidateId);
        assert.deepEqual(winner.moves, result.syntheticAssessment.candidate.moves);
        return winner;
      }
      await preview({ allocation, platform, facilities, result, reassess });
    }
    return result;
  } finally { for (const server of servers.reverse()) await server.close(); }
}

async function runAllocationCheck({ rounds = 2, ref = 'origin/feature/facilities-allocation-api', preview } = {}) {
  if (!Number.isInteger(rounds) || rounds < 1 || rounds > 2) throw Error('Run one or two clean-state rounds.');
  const provider = facilitiesSource(ref);
  const results = [];
  for (let round = 1; round <= rounds; round++) results.push(await runRound(round, provider, preview));
  if (rounds === 2) assert.deepEqual(results[0].proposal, results[1].proposal, 'Clean runs must produce identical complete proposals.');
  return { provenance: 'actual Allocation HTTP service with selected Facilities source, synthetic publication and synthetic Platform peer',
    scope: 'Allocation contract regression; not real Platform, AI, approval or notification integration',
    completeWorkflow: false, remainingDependencies: [25, 27, 28, 29], rounds: results };
}

module.exports = { runAllocationCheck };

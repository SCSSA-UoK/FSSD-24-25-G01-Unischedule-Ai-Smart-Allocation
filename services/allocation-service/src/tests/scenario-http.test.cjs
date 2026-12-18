const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const request = require('supertest');
const { createApp } = require('../app');
const { FIXTURE_NAMES, loadFixture } = require('../clients/fixture-clients');
const { AllocationInputError } = require('../validation/allocation-input');
const { getScenarioDetails } = require('../services/scenario-catalog');

function rawClients(data) {
  return {
    platformClient: { async getScenarioSnapshot() {
      return {
        mode: data.mode, scenarioId: data.scenarioId, scenarioRevision: data.scenarioRevision,
        timezone: data.timezone, constraints: data.constraints, sessions: data.sessions,
      };
    } },
    facilitiesClient: { async getRoomSnapshot() {
      return {
        mode: data.mode, facilitiesVersion: data.facilitiesVersion,
        rooms: data.rooms, restrictions: data.restrictions,
      };
    } },
  };
}

function assertError(response, status, code) {
  assert.equal(response.status, status);
  assert.equal(response.body.code, code);
  assert.equal(response.body.traceId, response.headers['x-request-id']);
  assert.equal(response.body.sessions, undefined);
  assert.equal(response.body.stack, undefined);
}

test('scenario catalog exposes seven labelled fixture summaries with direct search first', async () => {
  const response = await request(createApp()).get('/allocation/scenarios').expect(200);
  assert.equal(response.headers['cache-control'], 'no-store');
  assert.equal(response.body.mode, 'fixture');
  assert.equal(response.body.scenarios.length, 7);
  assert.equal(response.body.scenarios[0].scenarioId, 'scenario-direct-001');
  assert.deepEqual(response.body.scenarios.map((scenario) => scenario.scenarioId),
    [...FIXTURE_NAMES].sort().map((name) => loadFixture(name).scenarioId));
  for (const summary of response.body.scenarios) {
    const fixture = FIXTURE_NAMES.map(loadFixture).find((data) => data.scenarioId === summary.scenarioId);
    assert.deepEqual(Object.keys(summary).sort(), ['affectedSessionId', 'name', 'scenarioId']);
    assert.equal(summary.affectedSessionId, fixture.request.affectedSessionId);
    assert.ok(typeof summary.name === 'string' && summary.name.length > 0);
  }
});

test('scenario details return canonical source sessions and versions without fixture answers or room data', async () => {
  for (const name of FIXTURE_NAMES) {
    const data = loadFixture(name);
    const response = await request(createApp()).get(`/allocation/scenarios/${data.scenarioId}`).expect(200);
    assert.equal(response.headers['cache-control'], 'no-store');
    assert.deepEqual(response.body, {
      mode: 'fixture', scenarioId: data.scenarioId, scenarioRevision: data.scenarioRevision,
      facilitiesVersion: data.facilitiesVersion, timezone: 'Asia/Colombo', sessions: data.sessions,
    });
    for (const field of ['expected', 'request', 'candidates', 'rooms', 'restrictions']) {
      assert.equal(response.body[field], undefined);
    }
  }
});

test('injected source changes update enrollment, equipment, time and revision instead of using UI defaults', async () => {
  const data = loadFixture('direct-room');
  data.scenarioRevision = 4;
  data.facilitiesVersion = 'fixture-v2';
  const target = data.sessions.find((session) => session.sessionId === 'S007');
  target.registeredStudents = 67;
  target.requiredFacilities = ['projector', 'sound'];
  target.requiredWorkingComputers = 12;
  target.startAt = '2026-11-16T13:00:00+05:30';
  target.endAt = '2026-11-16T15:00:00+05:30';
  const reads = [];
  const clients = rawClients(data);
  const app = createApp({ clients: {
    platformClient: { async getScenarioSnapshot(id) { reads.push(id); return clients.platformClient.getScenarioSnapshot(id); } },
    facilitiesClient: { async getRoomSnapshot() { reads.push('rooms'); return clients.facilitiesClient.getRoomSnapshot(); } },
  } });
  const response = await request(app).get(`/allocation/scenarios/${data.scenarioId}`).expect(200);
  assert.equal(response.body.scenarioRevision, 4);
  assert.equal(response.body.facilitiesVersion, 'fixture-v2');
  assert.deepEqual(response.body.sessions.find((session) => session.sessionId === 'S007'), target);
  assert.deepEqual(reads.sort(), ['rooms', data.scenarioId].sort());
});

test('unknown scenarios return 404 and malformed identifiers fail before dependency reads', async () => {
  assertError(await request(createApp()).get('/allocation/scenarios/scenario-missing'), 404, 'SCENARIO_NOT_FOUND');
  let reads = 0;
  const clients = {
    platformClient: { async getScenarioSnapshot() { reads += 1; } },
    facilitiesClient: { async getRoomSnapshot() { reads += 1; } },
  };
  const response = await request(createApp({ clients })).get(`/allocation/scenarios/${encodeURIComponent('../secret')}`);
  assertError(response, 422, 'INVALID_INPUT');
  assert.equal(reads, 0);
});

test('a snapshot for another scenario is rejected rather than relabelled with the requested ID', async () => {
  const data = loadFixture('direct-room');
  data.scenarioId = 'scenario-other';
  const response = await request(createApp({ clients: rawClients(data) })).get('/allocation/scenarios/scenario-direct-001');
  assertError(response, 404, 'SCENARIO_NOT_FOUND');
});

test('duplicate session or room IDs cannot reach the explorer as ambiguous data', async () => {
  for (const field of ['sessions', 'rooms']) {
    const data = loadFixture('direct-room');
    data[field].push(structuredClone(data[field][0]));
    const response = await request(createApp({ clients: rawClients(data) })).get(`/allocation/scenarios/${data.scenarioId}`);
    assertError(response, 422, 'INVALID_INPUT');
  }
});

test('assigned sessions and restrictions must reference known room metadata', async () => {
  const brokenSession = loadFixture('direct-room');
  brokenSession.sessions[0].roomId = 'ROOM_MISSING';
  assertError(await request(createApp({ clients: rawClients(brokenSession) }))
    .get(`/allocation/scenarios/${brokenSession.scenarioId}`), 422, 'INVALID_SNAPSHOT');
  const brokenRestriction = loadFixture('no-solution');
  brokenRestriction.restrictions[0].roomId = 'ROOM_MISSING';
  assertError(await request(createApp({ clients: rawClients(brokenRestriction) }))
    .get(`/allocation/scenarios/${brokenRestriction.scenarioId}`), 422, 'INVALID_SNAPSHOT');
});

test('missing enrollment or working-computer facts are rejected instead of guessed', async () => {
  for (const change of [
    (data) => { delete data.sessions[0].registeredStudents; },
    (data) => { delete data.sessions[0].requiredWorkingComputers; },
    (data) => { delete data.rooms[0].usableComputers; },
  ]) {
    const data = loadFixture('direct-room');
    change(data);
    assertError(await request(createApp({ clients: rawClients(data) })).get(`/allocation/scenarios/${data.scenarioId}`),
      422, 'INVALID_INPUT');
  }
});

test('read failures preserve typed errors and sanitize unexpected dependency details', async () => {
  for (const [dependency, failure, status, code] of [
    ['platform', new Error('Private platform URL or credentials'), 503, 'DEPENDENCY_UNAVAILABLE'],
    ['facilities', new Error('Private facilities URL or credentials'), 503, 'DEPENDENCY_UNAVAILABLE'],
    ['platform', new AllocationInputError(409, 'STALE_SCENARIO', 'Reload scenario data.'), 409, 'STALE_SCENARIO'],
  ]) {
    const data = loadFixture('direct-room');
    const clients = rawClients(data);
    if (dependency === 'platform') clients.platformClient.getScenarioSnapshot = async () => { throw failure; };
    else clients.facilitiesClient.getRoomSnapshot = async () => { throw failure; };
    const response = await request(createApp({ clients })).get(`/allocation/scenarios/${data.scenarioId}`);
    assertError(response, status, code);
    assert.ok(!JSON.stringify(response.body).includes('Private'));
  }
});

test('scenario dependency waits have a bounded deadline while process health remains independent', async () => {
  const data = loadFixture('direct-room');
  const clients = rawClients(data);
  clients.facilitiesClient.getRoomSnapshot = () => new Promise(() => {});
  const app = createApp({ clients, searchOptions: { dependencyTimeoutMs: 20 } });
  await request(app).get('/health').expect(200);
  const response = await request(app).get(`/allocation/scenarios/${data.scenarioId}`);
  assertError(response, 504, 'DEPENDENCY_TIMEOUT');
});

test('catalog read failures are sanitized without partial successful fixture summaries', async (t) => {
  const filename = path.resolve(__dirname, '../../fixtures/direct-room.json');
  const read = fs.readFileSync;
  t.mock.method(fs, 'readFileSync', (target, ...args) => {
    if (typeof target === 'string' && path.resolve(target) === filename) throw new Error('Private fixture filesystem path');
    return read.call(fs, target, ...args);
  });
  const response = await request(createApp()).get('/allocation/scenarios');
  assertError(response, 503, 'DEPENDENCY_UNAVAILABLE');
  assert.equal(response.body.scenarios, undefined);
  assert.ok(!JSON.stringify(response.body).includes('Private'));
});

test('catalog defaults must identify an actual source session rather than hand-written expected answers', async (t) => {
  const filename = path.resolve(__dirname, '../../fixtures/direct-room.json');
  const data = loadFixture('direct-room');
  data.request.affectedSessionId = 'S999';
  const read = fs.readFileSync;
  t.mock.method(fs, 'readFileSync', (target, ...args) => {
    if (typeof target === 'string' && path.resolve(target) === filename) return JSON.stringify(data);
    return read.call(fs, target, ...args);
  });
  const response = await request(createApp()).get('/allocation/scenarios');
  assertError(response, 422, 'INVALID_SNAPSHOT');
});

test('scenario reads preserve source records, return independent copies and never save runs', async () => {
  const data = loadFixture('single-relocation');
  const before = structuredClone(data);
  const clients = rawClients(data);
  const first = await getScenarioDetails(data.scenarioId, clients);
  first.sessions[0].requiredFacilities.push('caller-change');
  first.sessions[0].registeredStudents = 1;
  assert.deepEqual(data, before);
  const second = await getScenarioDetails(data.scenarioId, clients);
  assert.deepEqual(second.sessions, before.sessions);
  let saves = 0;
  const app = createApp({ clients, runStore: { async save() { saves += 1; } } });
  await request(app).get('/allocation/scenarios').expect(200);
  await request(app).get(`/allocation/scenarios/${data.scenarioId}`).expect(200);
  assert.equal(saves, 0);
});

const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { createApp } = require('../app');
const { createInputClientsFromEnv } = require('../clients/live-input-clients');
const { createValidationClientFromEnv } = require('../clients/platform-validation-client');
const { startLiveContractPeers } = require('./support/live-contract-peers.cjs');

test('live search, score and assessment retain immutable history through the actual HTTP adapters', async t => {
  const peers = await startLiveContractPeers();
  t.after(() => peers.close());
  const before = peers.snapshots();
  // A test-only acknowledged store verifies HTTP/history transport, not MongoDB durability.
  const records = new Map();
  const runStore = {
    async save(record) { assert.equal(records.has(record.runId), false); records.set(record.runId, structuredClone(record)); },
    async findById(id) { return records.has(id) ? structuredClone(records.get(id)) : null; },
  };
  const env = {
    ALLOCATION_DATA_SOURCE: 'live', PLATFORM_BASE_URL: peers.platformUrl, PLATFORM_SERVICE_TOKEN: peers.credentials.platformToken,
    FACILITIES_BASE_URL: peers.facilitiesUrl, FACILITIES_SERVICE_TOKEN: peers.credentials.facilitiesToken,
    PLATFORM_VALIDATION_BASE_URL: peers.platformUrl, PLATFORM_VALIDATION_TOKEN: peers.credentials.platformToken,
  };
  const app = createApp({ clients: createInputClientsFromEnv(env), validationClient: createValidationClientFromEnv(env), runStore });
  const input = peers.requestFor('direct');
  const searched = await request(app).post('/allocation/candidates').send(input).expect(200);
  assert.equal(searched.body.mode, 'live');
  const plans = searched.body.candidates.map(({ candidateId, moves }) => ({ candidateId, moves }));
  const proposal = {
    scenarioId: input.scenarioId, scenarioRevision: input.scenarioRevision,
    affectedSessionId: input.affectedSessionId, allowedMoveCount: input.allowedMoveCount,
    facilitiesVersion: searched.body.facilitiesVersion, candidates: plans,
  };
  const scored = await request(app).post('/allocation/score').send(proposal).expect(200);
  assert.equal(scored.body.rankedCandidates[0].cost, 1);
  const assessed = await request(app).post('/allocation/validate').send(proposal).expect(200);
  assert.equal(assessed.body.validationStatus, 'valid');
  assert.equal(assessed.body.validatedCandidates.length, 1);
  assert.equal(assessed.headers.location, `/allocation/results/${assessed.body.runId}`);
  assert.equal(assessed.headers['x-allocation-persistence'], 'enabled');
  for (const response of [searched, scored, assessed]) {
    const stored = await request(app).get(`/allocation/results/${response.body.runId}`).expect(200);
    assert.equal(stored.body.historical, true);
    assert.equal(stored.body.mode, 'live');
    assert.deepEqual(stored.body.response, response.body);
    assert.doesNotMatch(JSON.stringify(stored.body), /owned-platform-contract-test-token|owned-facilities-contract-test-token/);
  }
  assert.deepEqual(peers.snapshots(), before);
  assert.ok(peers.requests.every(entry => entry.method === 'GET' || entry.method === 'POST' && entry.path.endsWith('/validate')));
});

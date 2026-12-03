const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { createApp } = require('../app');
const { MongoRunStore } = require('../models/mongo-run-store');
const { MAX_RUNS, parseAnalyticsWindow, summarizeRuns, getAnalytics } = require('../services/analytics');

const window = { from: '2026-12-01T00:00:00.000Z', to: '2026-12-03T00:00:00.000Z' };
const query = '/allocation/analytics?from=2026-12-01T00%3A00%3A00Z&to=2026-12-03T00%3A00%3A00Z';
const run = (changes = {}) => ({
  schemaVersion: 1, historical: true, operation: 'direct', status: 'completed', mode: 'fixture',
  createdAt: '2026-12-02T12:00:00.000Z', elapsedMs: 1, candidateCount: 1, validatedCount: 0,
  response: { candidates: [{ validationStatus: 'pending' }] }, ...changes,
});

test('default analytics window is exactly the preceding seven days and explicit offsets normalize to UTC', () => {
  assert.deepEqual(parseAnalyticsWindow({}, () => new Date('2026-12-03T12:30:00.123Z')), {
    from: '2026-11-26T12:30:00.123Z', to: '2026-12-03T12:30:00.123Z',
  });
  assert.deepEqual(parseAnalyticsWindow({ from: '2026-12-01T05:30:00+05:30', to: '2026-12-02T05:30:00+05:30' }), {
    from: '2026-12-01T00:00:00.000Z', to: '2026-12-02T00:00:00.000Z',
  });
  assert.doesNotThrow(() => parseAnalyticsWindow({ from: '2026-11-01T00:00:00Z', to: '2026-12-02T00:00:00Z' }));
});

test('analytics rejects unknown fields, incomplete ranges, malformed timestamps and ranges over 31 days', () => {
  for (const invalid of [
    { from: window.from }, { to: window.to }, { limit: '100000' }, { from: { $gte: window.from }, to: window.to },
    { from: [window.from], to: window.to }, { from: '2026-12-01T00:00:00', to: window.to },
    { from: '2026-02-30T00:00:00Z', to: window.to },
    { from: window.to, to: window.from }, { from: window.to, to: window.to },
    { from: '2026-11-01T00:00:00Z', to: '2026-12-03T00:00:00Z' },
  ]) assert.throws(() => parseAnalyticsWindow(invalid), { status: 422, code: 'INVALID_INPUT' });
});

test('search outcomes exclude submitted score and validation batches while candidate statuses remain occurrences', () => {
  const records = [
    run({ candidateCount: 2, elapsedMs: 1, response: { candidates: [{ validationStatus: 'pending' }, { validationStatus: 'pending' }] } }),
    run({ operation: 'single-displacement', status: 'truncated', candidateCount: 0, elapsedMs: 2, response: { candidates: [] } }),
    run({ operation: 'multi-step', elapsedMs: 3 }),
    run({ operation: 'score', candidateCount: 2, elapsedMs: 4, response: { rankedCandidates: [{ validationStatus: 'pending' }, { validationStatus: 'pending' }] } }),
    run({ operation: 'validate', candidateCount: 3, elapsedMs: 5, response: { rankedCandidates: [
      { validationStatus: 'valid' }, { validationStatus: 'invalid' }, { validationStatus: 'stale' },
    ] } }),
    run({ status: 'error', mode: null, candidateCount: 0, elapsedMs: 6, response: null }),
  ];
  const original = structuredClone(records);
  const result = summarizeRuns(records, window);
  assert.deepEqual(result.totals, {
    runs: 6, completed: 4, truncated: 1, errors: 1, fixtureRuns: 5, liveRuns: 0, unknownModeRuns: 1,
    candidateOccurrences: 8, validatedCandidateOccurrences: 0,
  });
  assert.deepEqual(result.operations, { direct: 2, 'single-displacement': 1, 'multi-step': 1, score: 1, validate: 1 });
  assert.deepEqual(result.searchOutcomes, {
    completeWithCandidates: 2, completeWithoutCandidates: 0,
    truncatedWithCandidates: 0, truncatedWithoutCandidates: 1, errors: 1,
  });
  assert.deepEqual(result.candidateStatuses, { pending: 5, invalid: 1, stale: 1, valid: 0, unclassified: 1 });
  assert.deepEqual(result.latency, { sampleCount: 6, p50Ms: 3, p95Ms: 6, maxMs: 6 });
  assert.deepEqual(records, original);
});

test('complete empty and truncated nonempty searches retain distinct outcome counts', () => {
  const result = summarizeRuns([
    run({ candidateCount: 0, response: { candidates: [] } }),
    run({ operation: 'multi-step', status: 'truncated' }),
  ], window);
  assert.equal(result.searchOutcomes.completeWithoutCandidates, 1);
  assert.equal(result.searchOutcomes.truncatedWithCandidates, 1);
});

test('live history is counted separately and only recorded Platform assessments contribute valid occurrences', () => {
  const assessment = {
    validationSource: 'platform',
    rankedCandidates: [
      { validationStatus: 'valid', validationEvidence: { source: 'platform', reportedStatus: 'valid' } },
      { validationStatus: 'invalid', validationEvidence: { source: 'platform', reportedStatus: 'invalid' } },
      { validationStatus: 'stale', validationEvidence: { source: 'platform', reportedStatus: 'valid' } },
    ],
  };
  const records = [
    run({ mode: 'live' }),
    run({ mode: 'live', operation: 'score', response: { rankedCandidates: [{ validationStatus: 'pending' }] } }),
    run({ mode: 'live', operation: 'validate', candidateCount: 3, validatedCount: 1, response: assessment }),
    run({ operation: 'validate', response: { validationSource: 'fixture', rankedCandidates: [{ validationStatus: 'valid' }] } }),
  ];
  const original = structuredClone(records);
  const result = summarizeRuns(records, window);
  assert.equal(result.totals.runs, 4);
  assert.equal(result.totals.liveRuns, 3);
  assert.equal(result.totals.fixtureRuns, 1);
  assert.equal(result.totals.unknownModeRuns, 0);
  assert.equal(result.totals.validatedCandidateOccurrences, 1);
  assert.deepEqual(result.candidateStatuses, { pending: 2, invalid: 1, stale: 1, valid: 1, unclassified: 1 });
  assert.equal(result.searchOutcomes.completeWithCandidates, 1);
  assert.deepEqual(records, original);
});

test('forged or inconsistent live validation counters cannot inflate historical validation counts', () => {
  const fakeValid = { validationStatus: 'valid', validationEvidence: { source: 'platform', reportedStatus: 'valid' } };
  const invalid = [
    run({ mode: 'live', validatedCount: 1 }),
    run({ mode: 'live', operation: 'score', validatedCount: 1, response: { validationSource: 'platform', rankedCandidates: [fakeValid] } }),
    run({ operation: 'validate', validatedCount: 1, response: { validationSource: 'platform', rankedCandidates: [fakeValid] } }),
    run({ mode: 'live', operation: 'validate', validatedCount: 1, response: { validationSource: 'fixture', rankedCandidates: [fakeValid] } }),
    run({ mode: 'live', operation: 'validate', validatedCount: 0, response: { validationSource: 'platform', rankedCandidates: [fakeValid] } }),
    run({ mode: 'live', operation: 'validate', validatedCount: 1, response: { validationSource: 'platform', rankedCandidates: [{ validationStatus: 'valid' }] } }),
    run({ mode: 'live', operation: 'validate', candidateCount: 1, validatedCount: 1,
      response: { validationSource: 'platform', rankedCandidates: [{ validationStatus: 'pending' }, fakeValid] } }),
  ];
  const result = summarizeRuns(invalid, window);
  assert.equal(result.excluded.invalidRecords, invalid.length);
  assert.equal(result.totals.runs, 0);
  assert.equal(result.candidateStatuses.valid, 0);
});

test('invalid count metadata and out-of-window records are excluded rather than inflating results', () => {
  const invalid = [
    run({ candidateCount: -1 }), run({ candidateCount: 1.5 }), run({ candidateCount: 51 }),
    run({ validatedCount: 2 }), run({ validatedCount: 1 }), run({ operation: 'apply' }),
    run({ schemaVersion: 2 }), run({ historical: false }), run({ mode: 'unrecognized' }),
    run({ status: 'error' }), run({ createdAt: window.to }), run({ createdAt: 'invalid' }), null,
  ];
  const result = summarizeRuns([...invalid, run({ createdAt: window.from })], window);
  assert.equal(result.excluded.invalidRecords, invalid.length);
  assert.equal(result.totals.runs, 1);
  assert.equal(result.totals.validatedCandidateOccurrences, 0);
});

test('missing statuses are unclassified and missing latency does not become a fabricated zero timing', () => {
  const result = summarizeRuns([
    run({ elapsedMs: undefined, response: null }), run({ elapsedMs: NaN }), run({ elapsedMs: -1 }),
  ], window);
  assert.equal(result.totals.runs, 3);
  assert.equal(result.candidateStatuses.unclassified, 1);
  assert.equal(result.excluded.missingLatency, 3);
  assert.deepEqual(result.latency, { sampleCount: 0, p50Ms: null, p95Ms: null, maxMs: null });
});

test('nearest-rank p50 and p95 use the actual sorted sample population', () => {
  const result = summarizeRuns(Array.from({ length: 20 }, (_, index) => run({ elapsedMs: 20 - index })), window);
  assert.deepEqual(result.latency, { sampleCount: 20, p50Ms: 10, p95Ms: 19, maxMs: 20 });
  const empty = summarizeRuns([], window);
  assert.equal(empty.totals.runs, 0);
  assert.equal(empty.truncated, false);
  assert.deepEqual(empty.latency, { sampleCount: 0, p50Ms: null, p95Ms: null, maxMs: null });
});

test('the extra record is only a cap sentinel and cannot affect counts or latency', () => {
  const records = Array.from({ length: MAX_RUNS }, () => run());
  const exact = summarizeRuns(records, window);
  assert.equal(exact.truncated, false);
  const capped = summarizeRuns([...records, run({ elapsedMs: 999999, candidateCount: 50 })], window);
  assert.equal(capped.truncated, true);
  assert.equal(capped.totals.runs, MAX_RUNS);
  assert.equal(capped.totals.candidateOccurrences, MAX_RUNS);
  assert.equal(capped.latency.maxMs, 1);
});

test('Mongo analytics reads use fixed scalar filters, a safe projection, stable order, a cap and a server deadline', async () => {
  const calls = [];
  const summaries = [run()];
  const cursor = {
    sort(value) { calls.push(['sort', value]); return this; },
    limit(value) { calls.push(['limit', value]); return this; },
    async toArray() { calls.push(['toArray']); return summaries; },
  };
  const store = new MongoRunStore({ collection: {
    find(filter, options) { calls.push(['find', filter, options]); return cursor; },
    async insertOne() { throw Error('Analytics must never insert records.'); },
  } });
  const result = await store.listSummaries({ ...window, limit: 1001 });
  assert.deepEqual(calls[0][1], { createdAt: { $gte: window.from, $lt: window.to } });
  assert.equal(calls[0][2].maxTimeMS, 5000);
  assert.deepEqual(calls[0][2].projection, {
    _id: 0, schemaVersion: 1, historical: 1, operation: 1, status: 1, createdAt: 1,
    elapsedMs: 1, mode: 1, candidateCount: 1, validatedCount: 1,
    'response.candidates.validationStatus': 1, 'response.rankedCandidates.validationStatus': 1,
    'response.validationSource': 1,
    'response.rankedCandidates.validationEvidence.source': 1,
    'response.rankedCandidates.validationEvidence.reportedStatus': 1,
  });
  assert.deepEqual(calls.slice(1), [['sort', { createdAt: -1, _id: -1 }], ['limit', 1001], ['toArray']]);
  result[0].candidateCount = 0;
  assert.equal(summaries[0].candidateCount, 1);
});

test('unsafe repository ranges and limits never reach Mongo', async () => {
  let reads = 0;
  const store = new MongoRunStore({ collection: { find() { reads++; throw Error('unexpected query'); } } });
  for (const options of [
    { ...window, from: { $ne: null } }, { ...window, to: 'invalid' }, { ...window, from: window.to },
    { from: '2026-10-01T00:00:00.000Z', to: window.to },
    ...[0, -1, 1002, 1.5, '1001'].map((limit) => ({ ...window, limit })),
  ]) await assert.rejects(store.listSummaries(options), { status: 422, code: 'INVALID_INPUT' });
  assert.equal(reads, 0);
});

test('Mongo and service analytics failures expose no database details', async () => {
  const store = new MongoRunStore({ collection: { find() { throw Error('private-db-secret'); } } });
  for (const read of [() => store.listSummaries(window), () => getAnalytics(window, store), () => getAnalytics(window, { async listSummaries() { return {}; } })]) {
    await assert.rejects(read(), (error) => error.status === 503
      && error.code === 'RUN_STORAGE_UNAVAILABLE' && !error.message.includes('private-db-secret'));
  }
});

test('analytics disabled by default is an explicit read-only 503 with trace and no-store headers', async () => {
  const response = await request(createApp()).get(query).expect(503);
  assert.equal(response.body.code, 'RUN_STORAGE_UNAVAILABLE');
  assert.equal(response.body.traceId, response.headers['x-request-id']);
  assert.equal(response.headers['cache-control'], 'no-store');
  assert.equal(response.headers['x-allocation-run-id'], undefined);
});

test('analytics HTTP returns actual stored summaries without persisting a new run or revalidating bookings', async () => {
  const calls = [];
  const app = createApp({ runStore: {
    async listSummaries(options) { calls.push(options); return [run()]; },
    async save() { throw Error('Analytics must not persist a run.'); },
  }, clients: {
    platformClient: { async getScenarioSnapshot() { throw Error('Analytics must not read timetable data.'); } },
    facilitiesClient: { async getRoomSnapshot() { throw Error('Analytics must not read physical data.'); } },
  } });
  const response = await request(app).get(query).expect(200);
  assert.deepEqual(calls, [{ ...window, limit: 1001 }]);
  assert.equal(response.body.source, 'allocation-run-history');
  assert.equal(response.body.historical, true);
  assert.equal(response.body.totals.runs, 1);
  assert.equal(response.body.candidateStatuses.pending, 1);
  assert.equal(response.body.candidateStatuses.valid, 0);
  assert.equal(response.headers['cache-control'], 'no-store');
  assert.ok(response.headers['x-request-id']);
  assert.equal(response.headers['x-allocation-persistence'], undefined);
  assert.equal(response.headers.location, undefined);
});

test('malformed or duplicate HTTP query parameters fail before any storage read', async () => {
  let reads = 0;
  const app = createApp({ runStore: { async listSummaries() { reads++; return []; } } });
  for (const suffix of ['?from=2026-12-01T00%3A00%3A00Z', '?limit=10000', '?from=a&from=b&to=c', '?from[$ne]=x&to=y']) {
    const response = await request(app).get(`/allocation/analytics${suffix}`).expect(422);
    assert.equal(response.body.code, 'INVALID_INPUT');
    assert.equal(response.headers['cache-control'], 'no-store');
  }
  assert.equal(reads, 0);
});

test('a broken configured store yields a sanitized HTTP 503 rather than successful empty analytics', async () => {
  const response = await request(createApp({ runStore: {
    async listSummaries() { throw Error('private-db-secret'); },
  } })).get(query).expect(503);
  assert.equal(response.body.code, 'RUN_STORAGE_UNAVAILABLE');
  assert.doesNotMatch(JSON.stringify(response.body), /private-db-secret/);
});

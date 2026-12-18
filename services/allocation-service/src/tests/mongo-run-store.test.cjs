const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { MongoClient } = require('mongodb');
const { MongoRunStore, createRunStoreFromEnv } = require('../models/mongo-run-store');

const runId = () => `run-${randomUUID()}`;

function assertStorageError(error) {
  assert.equal(error.status, 503);
  assert.equal(error.code, 'RUN_STORAGE_UNAVAILABLE');
  assert.doesNotMatch(error.message, /private-db-secret|credential-secret/);
  return true;
}

test('one acknowledged insert embeds the complete run without mutating the supplied record', async () => {
  const calls = [];
  const store = new MongoRunStore({ collection: {
    async insertOne(document) { calls.push(structuredClone(document)); document.response.moves[0].toRoomId = 'changed'; return { acknowledged: true }; },
  } });
  const record = { runId: runId(), response: { moves: [{ sessionId: 'S007', toRoomId: 'HALL_A' }] } };
  const original = structuredClone(record);
  await store.save(record);
  assert.deepEqual(record, original);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], { ...original, _id: record.runId });
});

test('unacknowledged, failed and duplicate writes cannot report successful storage or overwrite a run', async () => {
  for (const insertOne of [
    async () => ({ acknowledged: false }),
    async () => { throw new Error('private-db-secret'); },
    async () => { const error = new Error('private-db-secret duplicate'); error.code = 11000; throw error; },
  ]) {
    const store = new MongoRunStore({ collection: { insertOne } });
    await assert.rejects(store.save({ runId: runId(), response: {} }), assertStorageError);
  }
});

test('the document size guard rejects before attempting a Mongo write', async () => {
  let called = false;
  const store = new MongoRunStore({ maxDocumentBytes: 128, collection: {
    async insertOne() { called = true; return { acknowledged: true }; },
  } });
  await assert.rejects(store.save({ runId: runId(), response: { data: 'x'.repeat(256) } }), {
    status: 503, code: 'RUN_STORAGE_LIMIT',
  });
  assert.equal(called, false);
});

test('lookup uses one scalar ID filter and excludes Mongo internals from an isolated public copy', async () => {
  const id = runId();
  const stored = { _id: id, runId: id, historical: true, response: { candidates: [{ validationStatus: 'pending' }] } };
  const queries = [];
  const store = new MongoRunStore({ collection: {
    async findOne(filter, options) { queries.push({ filter, options }); return stored; },
  } });
  const result = await store.findById(id);
  assert.deepEqual(queries, [{ filter: { _id: id }, options: { projection: { _id: 0 } } }]);
  assert.equal(result._id, undefined);
  result.response.candidates[0].validationStatus = 'invalid';
  assert.equal(stored.response.candidates[0].validationStatus, 'pending');
});

test('missing IDs and read failures remain distinct, while malformed IDs never reach Mongo', async () => {
  let calls = 0;
  const store = new MongoRunStore({ collection: {
    async findOne() { calls++; return null; },
  } });
  assert.equal(await store.findById(runId()), null);
  for (const invalid of ['run-not-a-uuid', { $ne: null }, '$where', null]) {
    await assert.rejects(store.findById(invalid), { status: 422, code: 'INVALID_INPUT' });
  }
  assert.equal(calls, 1);
  const failing = new MongoRunStore({ collection: { async findOne() { throw Error('private-db-secret'); } } });
  await assert.rejects(failing.findById(runId()), assertStorageError);
});

test('storage stays disabled without explicit opt-in even when database URIs are present', async (t) => {
  const connect = t.mock.method(MongoClient.prototype, 'connect', async () => {
    throw new Error('Disabled storage must not connect.');
  });
  for (const mode of [undefined, 'disabled']) {
    assert.equal(await createRunStoreFromEnv({
      ALLOCATION_PERSISTENCE: mode, ALLOCATION_MONGODB_URI: 'credential-secret', MONGODB_URI: 'credential-secret',
    }), undefined);
  }
  assert.equal(connect.mock.callCount(), 0);
});

test('allocation URI overrides the shared URI while absent overrides preserve shared and local defaults', async (t) => {
  const connections = [];
  const databases = [];
  const indexes = [];
  let pings = 0;
  const collection = { async createIndex(index) { indexes.push(index); } };
  t.mock.method(MongoClient.prototype, 'connect', async function () {
    connections.push({
      srvHost: this.options.srvHost,
      hosts: this.options.hosts?.map((host) => host.toString()),
    });
    return this;
  });
  t.mock.method(MongoClient.prototype, 'db', function (name) {
    databases.push(name);
    return {
      async command(command) { assert.deepEqual(command, { ping: 1 }); pings++; },
      collection(name) { assert.equal(name, 'optimization_runs'); return collection; },
    };
  });
  const close = t.mock.method(MongoClient.prototype, 'close', async () => {});
  const cases = [
    {
      env: { ALLOCATION_MONGODB_URI: 'mongodb+srv://allocation-unit.invalid/', MONGODB_URI: 'credential-secret' },
      expected: { srvHost: 'allocation-unit.invalid', hosts: [] },
    },
    {
      env: { ALLOCATION_MONGODB_URI: 'mongodb://127.0.0.1:27101', MONGODB_URI: 'mongodb://127.0.0.1:27102' },
      expected: { srvHost: undefined, hosts: ['127.0.0.1:27101'] },
    },
    {
      env: { MONGODB_URI: 'mongodb://127.0.0.1:27102' },
      expected: { srvHost: undefined, hosts: ['127.0.0.1:27102'] },
    },
    {
      env: {},
      expected: { srvHost: undefined, hosts: ['127.0.0.1:27017'] },
    },
  ];
  for (const entry of cases) {
    const env = { ALLOCATION_PERSISTENCE: 'mongodb', ALLOCATION_DB: 'allocation_db', ...entry.env };
    const original = { ...env };
    const store = await createRunStoreFromEnv(env);
    assert.ok(store instanceof MongoRunStore);
    assert.deepEqual(connections.at(-1), entry.expected);
    assert.deepEqual(env, original);
    await store.close();
  }
  assert.deepEqual(databases, cases.map(() => 'allocation_db'));
  assert.equal(pings, cases.length);
  assert.equal(indexes.length, cases.length * 2);
  assert.equal(close.mock.callCount(), cases.length);
});

test('invalid mode, database ownership and URI fail with value-free configuration errors', async () => {
  for (const env of [
    { ALLOCATION_PERSISTENCE: 'credential-secret' },
    { ALLOCATION_PERSISTENCE: 'mongodb', ALLOCATION_DB: 'platform_db' },
    { ALLOCATION_PERSISTENCE: 'mongodb', ALLOCATION_DB: 'facilities_db' },
    { ALLOCATION_PERSISTENCE: 'mongodb', ALLOCATION_DB: 'allocation_bad/name' },
    { ALLOCATION_PERSISTENCE: 'mongodb', MONGODB_URI: 'credential-secret' },
    { ALLOCATION_PERSISTENCE: 'mongodb', ALLOCATION_MONGODB_URI: 'credential-secret', MONGODB_URI: 'mongodb://127.0.0.1:27017' },
    { ALLOCATION_PERSISTENCE: 'mongodb', ALLOCATION_MONGODB_URI: '', MONGODB_URI: 'mongodb://127.0.0.1:27017' },
  ]) {
    await assert.rejects(createRunStoreFromEnv(env), (error) => {
      assert.doesNotMatch(error.message, /credential-secret|platform_db|facilities_db/);
      return true;
    });
  }
});

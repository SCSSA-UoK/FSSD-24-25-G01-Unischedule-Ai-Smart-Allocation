const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { connectDb } = require('../config/db');
const { Storage } = require('../services/storage');

test('MongoDB connection uses configured URI and database', async (t) => {
  t.mock.method(console, 'log', () => {});
  t.mock.method(mongoose, 'connect', async (uri, options) => {
    assert.equal(uri, 'mongodb://operations');
    assert.equal(options.dbName, 'operations_db');
  });
  await connectDb({ mongoUri: 'mongodb://operations', operationsDb: 'operations_db' });
});

test('connection failure rejects in live mode and permits explicit memory mode', async (t) => {
  t.mock.method(mongoose, 'connect', async () => { throw new Error('connection refused'); });
  const warning = t.mock.method(console, 'warn', () => {});
  await assert.rejects(connectDb({ allowInMemoryStorage: false }), /Operations MongoDB connection failed/);
  assert.equal(warning.mock.callCount(), 0);
  await connectDb({ allowInMemoryStorage: true });
  assert.match(warning.mock.calls[0].arguments[0], /explicit mock\/test mode/);
});

test('disconnected storage rejects reads and writes in live mode without changing cache', async (t) => {
  const previous = process.env.USE_MOCK_CLIENTS;
  const previousNodeEnv = process.env.NODE_ENV;
  t.after(() => {
    if (previous === undefined) delete process.env.USE_MOCK_CLIENTS;
    else process.env.USE_MOCK_CLIENTS = previous;
    if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousNodeEnv;
  });
  process.env.USE_MOCK_CLIENTS = 'false';
  process.env.NODE_ENV = 'production';
  const storage = new Storage();
  await assert.rejects(storage.listDisruptions(), { code: 'DATABASE_UNAVAILABLE', status: 503 });
  await assert.rejects(storage.saveDisruption({ disruptionId: 'test' }), { code: 'DATABASE_UNAVAILABLE' });
  assert.equal(storage.disruptions.size, 0);
  process.env.NODE_ENV = 'test';
  await storage.saveDisruption({ disruptionId: 'test' });
  assert.equal((await storage.getDisruptionById('test')).disruptionId, 'test');
});

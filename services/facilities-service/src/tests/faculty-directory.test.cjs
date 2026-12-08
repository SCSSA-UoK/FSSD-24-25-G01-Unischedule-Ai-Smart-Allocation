const assert = require('node:assert/strict');
const { test } = require('node:test');
const rooms = require('../../../../data/facilities/faculty-science-rooms.json');
const { seedFacultyDirectory } = require('../services/seed-faculty-directory');

test('canonical room codes are unique with the specified building counts and notes', () => {
  assert.equal(new Set(rooms.map((room) => room.code)).size, 15);
  assert.deepEqual(Object.fromEntries(['A7', 'A8', 'A11', 'B1'].map((building) =>
    [building, rooms.filter((room) => room.building === building).length])), { A7: 3, A8: 1, A11: 4, B1: 7 });
  assert.equal(rooms.find((room) => room.code === 'B1 324').type, null);
  assert.match(rooms.find((room) => room.code === 'B1 223').notes, /Ground-floor physics/);
  assert.ok(rooms.every((room) => room.notes));
});

test('seeding twice inserts once, preserves admin edits, user rooms, demos and references', async () => {
  const documents = new Map([
    ['SCI-101', { code: 'SCI-101', id: 'fac-001', bookingIds: ['booking-1'] }],
    ['USER 1', { code: 'USER 1', capacity: 20 }],
  ]);
  const collection = {
    async updateOne(query, update, options) {
      assert.equal(options.upsert, true);
      assert.deepEqual(Object.keys(update), ['$setOnInsert']);
      if (documents.has(query.code)) return { upsertedCount: 0 };
      documents.set(query.code, structuredClone(update.$setOnInsert));
      return { upsertedCount: 1 };
    },
    async countDocuments(query) { return query.code.$in.filter((code) => documents.has(code)).length; },
  };
  const db = { collection(name) { assert.equal(name, 'facilities'); return collection; } };
  assert.deepEqual(await seedFacultyDirectory(db), { inserted: 15, count: 15, preservedDemoRecords: 1 });
  for (const room of rooms) {
    assert.equal(documents.get(room.code).capacity, null);
    assert.equal(documents.get(room.code).status, 'Unknown');
  }
  documents.get('B1 223').capacity = 40;
  documents.get('B1 223').status = 'Maintenance';
  documents.get('B1 223').notes = 'Admin correction';
  assert.deepEqual(await seedFacultyDirectory(db), { inserted: 0, count: 15, preservedDemoRecords: 1 });
  assert.equal(documents.size, 17);
  assert.equal(documents.get('B1 223').capacity, 40);
  assert.equal(documents.get('B1 223').status, 'Maintenance');
  assert.equal(documents.get('B1 223').notes, 'Admin correction');
  assert.deepEqual(documents.get('SCI-101').bookingIds, ['booking-1']);
  assert.equal(documents.get('USER 1').capacity, 20);
});

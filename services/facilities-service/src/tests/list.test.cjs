const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../app');

const rooms = [
  { _id: 'faculty-science:A7 308', id: 'directory-id', code: 'A7 308', name: 'Room 308', building: 'A7', capacity: null, internal: 'private' },
  { _id: 'another-room', id: 'legacy-id', code: 'B1 223', name: 'Physics lab', building: 'B1', capacity: 40, status: 'Available' },
];

test('facilities reads only the existing collection, preserving identities and unknown capacity', async (t) => {
  let documents = rooms;
  let reads = 0;
  const db = { collection(name) {
    assert.equal(name, 'facilities');
    return { async findOne(query) { return documents?.find(room => room._id === query._id) ?? null; }, find(query) {
      assert.deepEqual(query, {});
      reads++;
      return { sort(order) {
        assert.deepEqual(order, { code: 1, _id: 1 });
        return { async toArray() {
          if (!documents) throw Error('private driver details');
          return documents;
        } };
      } };
    } };
  } };
  const server = createApp({ db }).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const url = `http://127.0.0.1:${server.address().port}/api/facilities`;
  const response = await fetch(url);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const [first, second] = await response.json();
  assert.deepEqual(first, { _id: rooms[0]._id, id: 'directory-id', code: 'A7 308', name: 'Room 308', building: 'A7', floor: '', type: null, capacity: null, status: 'Unknown', equipment: [], notes: '' });
  assert.equal(second.capacity, 40);
  assert.equal(second.status, 'Available');
  assert.deepEqual(await (await fetch(`${url}/${encodeURIComponent(first._id)}`)).json(), first);
  assert.equal((await fetch(`${url}/missing`)).status, 404);
  assert.equal((await fetch(url, { method: 'POST' })).status, 403);
  for (const method of ['PUT', 'DELETE']) assert.equal((await fetch(`${url}/${encodeURIComponent(first._id)}`, { method })).status, 403);
  for (const method of ['PUT', 'PATCH', 'DELETE']) assert.equal((await fetch(url, { method })).status, 405);
  assert.equal(reads, 1);
  documents = [];
  assert.deepEqual(await (await fetch(url)).json(), []);
  documents = null;
  const failure = await fetch(url);
  assert.equal(failure.status, 503);
  assert.doesNotMatch(await failure.text(), /private driver details/);
});

test('room writes fail closed without an isolated database even when passed an edit flag', async (t) => {
  const db = { databaseName: 'facilities_db', collection() { assert.fail('Disabled edit must not access collection'); } };
  const server = createApp({ db, editEnabled: true }).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const url = `http://127.0.0.1:${server.address().port}/api/facilities`;
  for (const [method, target] of [['POST', url], ['PUT', `${url}/room`], ['DELETE', `${url}/room`]]) {
    const response = await fetch(target, { method });
    assert.equal(response.status, 403);
  }
});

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
    return { find(query) {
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
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) assert.equal((await fetch(url, { method })).status, 405);
  assert.equal(reads, 1);
  documents = [];
  assert.deepEqual(await (await fetch(url)).json(), []);
  documents = null;
  const failure = await fetch(url);
  assert.equal(failure.status, 503);
  assert.doesNotMatch(await failure.text(), /private driver details/);
});

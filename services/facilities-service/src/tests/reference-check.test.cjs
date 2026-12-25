const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('node:http');
const { checkReferences } = require('../services/reference-check');

const room = { _id: 'facility:test', id: 'directory:test', code: 'TEST A1' };

test('deletion requires a complete identity-matched synthetic answer', async (t) => {
  assert.equal((await checkReferences(room)).status, 503);
  let answer;
  const server = createServer((req, res) => {
    const query = new URL(req.url, 'http://localhost').searchParams;
    assert.equal(query.get('facilityId'), room._id);
    assert.equal(query.get('directoryId'), room.id);
    assert.equal(query.get('roomCode'), room.code);
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(answer));
  }).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const url = `http://127.0.0.1:${server.address().port}`;
  const valid = { fixture: true, complete: true, facilityId: room._id, directoryId: room.id, roomCode: room.code, state: 'unreferenced' };
  answer = valid;
  assert.equal((await checkReferences(room, url)).status, 200);
  answer = { ...valid, state: 'referenced' };
  assert.equal((await checkReferences(room, url)).status, 409);
  for (const change of [{ fixture: false }, { complete: false }, { roomCode: 'other' }, { directoryId: 'other' }, { facilityId: 'other' }, { state: 'unknown' }]) {
    answer = { ...valid, ...change };
    assert.equal((await checkReferences(room, url)).status, 503);
  }
});

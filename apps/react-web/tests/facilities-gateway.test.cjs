const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('node:http');
const { require: tsRequire } = require('tsx/cjs/api');
const { createApp } = tsRequire('../server/app.ts', __filename);

async function listen(server, t) {
  server.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}

test('Facilities gateway reads from its fixed upstream and blocks writes', async (t) => {
  const rooms = [{ _id: 'mongo-id', id: 'directory-id', code: 'TEST 1', capacity: null }];
  let calls = 0;
  let failure = false;
  const upstream = await listen(createServer((req, res) => {
    calls++;
    assert.equal(req.method, 'GET');
    assert.equal(req.url, '/api/facilities');
    res.writeHead(failure ? 503 : 200, { 'Content-Type': 'application/json', 'X-Facilities-Edit-Enabled': 'true' });
    res.end(JSON.stringify(failure ? { message: 'private upstream error' } : rooms));
  }), t);
  const previous = process.env.FACILITIES_API_URL;
  process.env.FACILITIES_API_URL = upstream;
  t.after(() => {
    if (previous === undefined) delete process.env.FACILITIES_API_URL;
    else process.env.FACILITIES_API_URL = previous;
  });
  const gateway = await listen(createServer(createApp()), t);
  const url = `${gateway}/api/facilities`;
  const response = await fetch(url);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), rooms);
  assert.equal(response.headers.get('X-Facilities-Edit-Enabled'), 'false');
  assert.equal((await fetch(`${url}/mongo-id`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: '{"capacity":40}' })).status, 403);
  assert.equal((await fetch(url, { method: 'POST' })).status, 403);
  assert.equal((await fetch(`${url}/mongo-id`, { method: 'DELETE' })).status, 403);
  for (const method of ['PATCH', 'DELETE']) assert.equal((await fetch(url, { method })).status, 405);
  assert.equal(calls, 1);
  failure = true;
  const error = await fetch(url);
  assert.equal(error.status, 502);
  assert.doesNotMatch(await error.text(), /private upstream error/);
});

test('Facilities detail encodes the MongoDB identity once and diagnoses an outdated backend', async (t) => {
  const room = { _id: 'local:test A1', id: 'synthetic-1', code: 'TEST A1', capacity: null };
  let status = 405;
  let response = { message: 'Only room editing is available.' };
  const upstream = await listen(createServer((req, res) => {
    assert.equal(req.method, 'GET');
    assert.equal(req.url, '/api/facilities/local%3Atest%20A1');
    res.writeHead(status, { 'Content-Type': 'application/json', 'X-Facilities-Edit-Enabled': 'true' });
    res.end(JSON.stringify(response));
  }), t);
  const previous = process.env.FACILITIES_API_URL;
  process.env.FACILITIES_API_URL = upstream;
  t.after(() => {
    if (previous === undefined) delete process.env.FACILITIES_API_URL;
    else process.env.FACILITIES_API_URL = previous;
  });
  const gateway = await listen(createServer(createApp({ facilitiesEditEnabled: true })), t);
  const target = `${gateway}/api/facilities/${encodeURIComponent(room._id)}`;
  const stale = await fetch(target);
  assert.equal(stale.status, 502);
  assert.match((await stale.json()).message, /does not support room details.*Restart/);
  status = 200;
  response = room;
  const current = await fetch(target);
  assert.equal(current.status, 200);
  assert.deepEqual(await current.json(), room);
  assert.equal(current.headers.get('X-Facilities-Edit-Enabled'), 'true');
  response = { ...room, _id: room.id };
  assert.equal((await fetch(target)).status, 502);
  status = 404;
  response = { message: 'Room not found.' };
  assert.equal((await fetch(target)).status, 404);
});

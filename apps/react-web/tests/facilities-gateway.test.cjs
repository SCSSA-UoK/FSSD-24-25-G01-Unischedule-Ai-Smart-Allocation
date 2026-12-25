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
    res.writeHead(failure ? 503 : 200, { 'Content-Type': 'application/json' });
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
  for (const method of ['POST', 'PATCH', 'DELETE']) assert.equal((await fetch(url, { method })).status, 405);
  assert.equal(calls, 1);
  failure = true;
  const error = await fetch(url);
  assert.equal(error.status, 502);
  assert.doesNotMatch(await error.text(), /private upstream error/);
});

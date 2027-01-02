const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { checkAllocation } = require('../check-allocation.cjs');

async function peer(t, changes = {}) {
  const catalogue = { mode: 'fixture', scenarios: [{ scenarioId: 'fixture-test', name: 'Test scenario' }] };
  const replies = {
    '/health': [200, { status: 'ok', service: 'allocation-service' }],
    '/allocation/scenarios': [200, catalogue],
    '/allocation/api/scenarios': [200, catalogue],
    '/allocation/api/reference-sessions': [503, { code: 'PLATFORM_REFERENCE_UNAVAILABLE' }],
    '/allocation/api/analytics': [503, { code: 'RUN_STORAGE_UNAVAILABLE' }],
    ...changes,
  };
  const server = http.createServer((request, response) => {
    const reply = replies[request.url] ?? [404, { code: 'NOT_FOUND' }];
    if (reply === 'stall') return;
    const [status, body, contentType = 'application/json'] = reply;
    response.writeHead(status, { 'Content-Type': contentType });
    response.end(contentType === 'application/json' ? JSON.stringify(body) : String(body));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); return new Promise(resolve => server.close(resolve)); });
  const port = server.address().port;
  return { port, allocationPort: port, timeoutMs: 1000 };
}

test('required connections pass without Platform or MongoDB and optional gaps stay explicit', async t => {
  const report = await checkAllocation(await peer(t));
  assert.equal(report.ok, true);
  assert.equal(report.results.filter(item => item.state === 'PASS').length, 3);
  assert.equal(report.results.filter(item => item.state === 'OPTIONAL').length, 2);
  assert.match(report.results[3].detail, /Platform/);
  assert.match(report.results[4].detail, /MongoDB/);
});

test('the screenshot combination identifies the missing route and disconnected backend independently', async t => {
  const options = await peer(t, {
    '/allocation/api/scenarios': [502, { code: 'ALLOCATION_UNAVAILABLE', message: 'PRIVATE_TEST_CONNECTION_DETAIL' }],
    '/allocation/api/reference-sessions': [404, { code: 'NOT_FOUND' }],
  });
  const report = await checkAllocation(options);
  assert.equal(report.ok, false);
  assert.equal(report.results[2].state, 'FAIL');
  assert.match(report.results[2].detail, /ALLOCATION_UNAVAILABLE/);
  assert.equal(report.results[3].state, 'FAIL');
  assert.match(report.results[3].detail, /old gateway/);
  assert.doesNotMatch(JSON.stringify(report), /PRIVATE_TEST_CONNECTION_DETAIL/);
});

test('a different web app returning HTML with status 200 is not reported as a working gateway', async t => {
  const report = await checkAllocation(await peer(t, {
    '/allocation/api/scenarios': [200, '<!doctype html><title>Another app</title>', 'text/html'],
  }));
  assert.equal(report.ok, false);
  assert.match(report.results[2].detail, /not usable JSON/);
});

test('a gateway pointing at a different scenario source fails instead of claiming connection success', async t => {
  const report = await checkAllocation(await peer(t, {
    '/allocation/api/scenarios': [200, { mode: 'live', scenarios: [] }],
  }));
  assert.equal(report.ok, false);
  assert.match(report.results[2].detail, /same scenario source/);
});

test('timed-out API reads finish and do not report false empty data', async t => {
  const options = await peer(t, { '/health': 'stall' });
  const report = await checkAllocation({ ...options, timeoutMs: 100 });
  assert.equal(report.ok, false);
  assert.equal(report.results[0].state, 'FAIL');
  assert.match(report.results[0].detail, /No response/);
});

test('invalid diagnostic ports are rejected before any request', async () => {
  await assert.rejects(checkAllocation({ port: 0 }), /valid website/);
  await assert.rejects(checkAllocation({ allocationPort: 65536 }), /valid website/);
});

test('a live catalogue without dated/physical snapshots is not a completed input connection', async t => {
  const live = { mode: 'live', scenarios: [{ scenarioId: 'real-scenario', name: 'Dated scenario' }] };
  const report = await checkAllocation(await peer(t, {
    '/allocation/scenarios': [200, live], '/allocation/api/scenarios': [200, live],
  }));
  assert.equal(report.mode, 'live');
  assert.equal(report.ok, false);
  assert.equal(report.results.at(-1).state, 'FAIL');
});

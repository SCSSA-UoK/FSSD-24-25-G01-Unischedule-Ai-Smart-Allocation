const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const ts = require('typescript');

// Exercise the current gateway without starting servers or importing config/.env.
const sourcePath = path.resolve(__dirname, '../server/allocation.ts');
const compiled = ts.transpileModule(fs.readFileSync(sourcePath, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;

function gateway(fetchImpl = async () => { throw Error('Unexpected upstream request.'); }, env = {}) {
  const calls = [];
  const exports = {};
  const sandbox = {
    module: { exports }, exports, require: createRequire(sourcePath),
    process: { env: { ALLOCATION_API_URL: 'http://127.0.0.1:4567', ALLOCATION_API_TIMEOUT_MS: '1000', ...env } },
    fetch: async (url, options) => { calls.push({ url: String(url), options }); return fetchImpl(url, options); },
    Request, Response, Headers, URL, Buffer, ReadableStream, AbortSignal, AbortController, setTimeout, clearTimeout,
  };
  vm.runInNewContext(compiled, sandbox, { filename: sourcePath });
  return {
    calls,
    async send(route, options = {}) {
      const request = new Request(`http://browser.example.test/allocation/api/${route}`, options);
      const segments = new URL(request.url).pathname.slice('/allocation/api/'.length).split('/');
      return sandbox.module.exports.forward(request, segments);
    },
  };
}

async function failure(response, status, code) {
  assert.equal(response.status, status);
  const body = await response.json();
  assert.equal(body.code, code);
  assert.equal(body.traceId, response.headers.get('x-request-id'));
  assert.match(body.traceId, /^[0-9a-f-]{36}$/);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  return body;
}

test('the current reference route reaches the configured Allocation origin rather than the old gateway 404', async () => {
  const payload = { source: 'platform-reference', purpose: 'reference-only', sessions: [] };
  const app = gateway(async () => Response.json(payload));
  const response = await app.send('reference-sessions');
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), payload);
  assert.equal(app.calls.length, 1);
  assert.equal(app.calls[0].url, 'http://127.0.0.1:4567/allocation/reference-sessions');
  assert.equal(app.calls[0].options.method, 'GET');
  assert.equal(response.headers.get('cache-control'), 'no-store');
});

test('scenario catalogue and details use the fixed backend origin and preserve API responses', async () => {
  const app = gateway(async () => Response.json({ mode: 'fixture', scenarios: [] }));
  for (const route of ['scenarios', 'scenarios/scenario-direct-001']) {
    const response = await app.send(route);
    assert.equal(response.status, 200);
    assert.equal((await response.json()).mode, 'fixture');
    assert.equal(app.calls.at(-1).url, `http://127.0.0.1:4567/allocation/${route}`);
  }
});

test('an older backend reference 404 is forwarded distinctly from a gateway route rejection', async () => {
  const app = gateway(async () => Response.json({
    code: 'NOT_FOUND', message: 'Route not found.', traceId: 'backend-trace-001',
  }, { status: 404, headers: { 'x-request-id': 'backend-trace-001' } }));
  const response = await app.send('reference-sessions');
  assert.equal(app.calls.length, 1);
  assert.equal(response.status, 404);
  assert.equal((await response.json()).message, 'Route not found.');
  assert.equal(response.headers.get('x-request-id'), 'backend-trace-001');
});

test('unsupported paths, methods and reference queries are rejected before reaching any upstream', async () => {
  const app = gateway();
  for (const [route, options] of [
    ['apply', {}], ['reference-sessions/', {}], ['reference-sessions?url=https://other.example.test', {}],
    ['scenarios?url=https://other.example.test', {}], ['scenarios/invalid.id', {}],
    ['reference-sessions', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }],
    ['apply', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }],
  ]) {
    const body = await failure(await app.send(route, options), 404, 'NOT_FOUND');
    assert.equal(body.message, 'Allocation route was not found.');
  }
  assert.equal(app.calls.length, 0);
});

test('analytics accepts its bounded date query while unknown or repeated query fields never reach Allocation', async () => {
  const app = gateway(async () => Response.json({ historical: true }));
  const params = new URLSearchParams({ from: '2026-12-01T00:00:00Z', to: '2026-12-02T00:00:00Z' });
  assert.equal((await app.send(`analytics?${params}`)).status, 200);
  const target = new URL(app.calls[0].url);
  assert.equal(target.origin, 'http://127.0.0.1:4567');
  assert.equal(target.pathname, '/allocation/analytics');
  assert.equal(target.searchParams.get('from'), params.get('from'));
  assert.equal(target.searchParams.get('to'), params.get('to'));
  for (const query of ['url=https://other.example.test', 'from=a&from=b', `from=${'a'.repeat(41)}`]) {
    await failure(await app.send(`analytics?${query}`), 422, 'INVALID_INPUT');
  }
  assert.equal(app.calls.length, 1);
});

test('a configured address returning HTML yields a protocol diagnosis instead of an unavailable-service error', async () => {
  const app = gateway(async () => new Response('<html>PRIVATE_HTML_BODY</html>', { headers: { 'content-type': 'text/html' } }));
  const body = await failure(await app.send('scenarios'), 502, 'INVALID_ALLOCATION_RESPONSE');
  assert.match(body.message, /ALLOCATION_API_URL/);
  assert.match(body.message, /restart the web server/i);
  assert.doesNotMatch(JSON.stringify(body), /PRIVATE_HTML_BODY/);
});

test('malformed JSON advertised as API data yields a sanitized protocol error', async () => {
  const app = gateway(async () => new Response('PRIVATE_MALFORMED_JSON', { headers: { 'content-type': 'application/json' } }));
  const body = await failure(await app.send('reference-sessions'), 502, 'INVALID_ALLOCATION_RESPONSE');
  assert.match(body.message, /invalid API data/i);
  assert.doesNotMatch(JSON.stringify(body), /PRIVATE_MALFORMED_JSON/);
});

test('an unreachable Allocation service retains the screenshot connection-error diagnosis', async () => {
  const app = gateway(async () => { throw Error('PRIVATE_CONNECTION_DETAIL'); });
  const body = await failure(await app.send('scenarios'), 502, 'ALLOCATION_UNAVAILABLE');
  assert.equal(body.message, 'The allocation service is unavailable. Please try again shortly.');
  assert.doesNotMatch(JSON.stringify(body), /PRIVATE_CONNECTION_DETAIL/);
});

test('a valid JSON dependency error passes through without being relabelled as a gateway network failure', async () => {
  const expected = { code: 'PLATFORM_REFERENCE_UNAVAILABLE', message: 'Platform reference data is unavailable.', traceId: 'backend-reference-trace' };
  const app = gateway(async () => Response.json(expected, { status: 503, headers: { 'x-request-id': expected.traceId } }));
  const response = await app.send('reference-sessions');
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), expected);
  assert.equal(response.headers.get('x-request-id'), expected.traceId);
});

test('browser credentials and arbitrary headers are not forwarded with an allowed JSON search', async () => {
  const input = { scenarioId: 'scenario-direct-001', affectedSessionId: 'S007' };
  const app = gateway(async () => Response.json({ candidates: [] }));
  const response = await app.send('candidates', {
    method: 'POST', headers: {
      'content-type': 'application/json', authorization: 'Bearer PRIVATE_BROWSER_TOKEN',
      cookie: 'session=PRIVATE_COOKIE', 'x-private-browser-header': 'PRIVATE_HEADER',
    }, body: JSON.stringify(input),
  });
  assert.equal(response.status, 200);
  const { url, options } = app.calls[0];
  assert.equal(url, 'http://127.0.0.1:4567/allocation/candidates');
  assert.equal(options.method, 'POST');
  assert.deepEqual(JSON.parse(options.body), input);
  const sent = new Headers(options.headers);
  assert.equal(sent.get('content-type'), 'application/json');
  assert.equal(sent.get('authorization'), null);
  assert.equal(sent.get('cookie'), null);
  assert.equal(sent.get('x-private-browser-header'), null);
  assert.equal(options.redirect, 'error');
});

test('a stalled API body is cancelled when the configured whole-request deadline expires', { timeout: 3000 }, async () => {
  let cancelled = 0;
  const app = gateway(async () => new Response(new ReadableStream({
    start(controller) { controller.enqueue(Buffer.from('{')); },
    cancel() { cancelled++; },
  }), { headers: { 'content-type': 'application/json' } }));
  // AbortSignal.timeout uses an unref'ed timer; keep this isolated test alive to observe it.
  const keepAlive = setTimeout(() => {}, 2500);
  try {
    await failure(await app.send('scenarios'), 504, 'ALLOCATION_TIMEOUT');
    assert.equal(app.calls.length, 1);
    assert.equal(cancelled, 1);
  } finally {
    clearTimeout(keepAlive);
  }
});

test('caller cancellation reaches the upstream request and returns the controlled timeout response', async () => {
  let started;
  const fetched = new Promise((resolve) => { started = resolve; });
  const app = gateway((url, options) => new Promise((resolve, reject) => {
    options.signal.addEventListener('abort', () => reject(new Error('Cancelled by browser.')), { once: true });
    started();
  }));
  const controller = new AbortController();
  const pending = app.send('scenarios', { signal: controller.signal });
  await fetched;
  controller.abort();
  await failure(await pending, 504, 'ALLOCATION_TIMEOUT');
  assert.equal(app.calls[0].options.signal.aborted, true);
});

test('invalid origins and out-of-range deadlines fail configuration before any request is sent', async () => {
  for (const env of [
    { ALLOCATION_API_URL: 'https://private-user:private-password@example.test' },
    { ALLOCATION_API_URL: 'https://allocation.example.test/subpath' },
    { ALLOCATION_API_TIMEOUT_MS: '999' }, { ALLOCATION_API_TIMEOUT_MS: '30001' },
  ]) {
    const app = gateway(undefined, env);
    const body = await failure(await app.send('scenarios'), 500, 'ALLOCATION_CONFIGURATION');
    assert.doesNotMatch(JSON.stringify(body), /private-user|private-password/);
    assert.equal(app.calls.length, 0);
  }
});

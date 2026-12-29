const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { once } = require('node:events');
const { loadFixture } = require('../clients/fixture-clients');
const {
  PlatformSnapshotClient, FacilitiesSnapshotClient, createInputClientsFromEnv, isLiveInputClients,
} = require('../clients/live-input-clients');
const { AllocationInputError } = require('../validation/allocation-input');

const PLATFORM_TOKEN = 'unit-platform-service-token';
const FACILITIES_TOKEN = 'unit-facilities-service-token';
const PRIVATE_TEXT = 'PRIVATE_UPSTREAM_BODY';

function snapshots() {
  const fixture = loadFixture('single-relocation');
  return {
    catalog: { mode: 'live', scenarios: [{ scenarioId: fixture.scenarioId, name: 'Room recovery' }] },
    platform: {
      mode: 'live', scenarioId: fixture.scenarioId, scenarioRevision: fixture.scenarioRevision,
      timezone: fixture.timezone, constraints: fixture.constraints, sessions: fixture.sessions,
    },
    rooms: { mode: 'live', facilitiesVersion: fixture.facilitiesVersion, rooms: fixture.rooms },
    restrictions: { mode: 'live', facilitiesVersion: fixture.facilitiesVersion, restrictions: fixture.restrictions },
  };
}

function response(body, { status = 200, headers = {} } = {}) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
}

function platform(fetchImpl, options = {}) {
  return new PlatformSnapshotClient({ baseUrl: 'https://platform.invalid', serviceToken: PLATFORM_TOKEN, fetchImpl, ...options });
}

function facilities(fetchImpl, options = {}) {
  return new FacilitiesSnapshotClient({ baseUrl: 'https://facilities.invalid', serviceToken: FACILITIES_TOKEN, fetchImpl, ...options });
}

async function assertError(promise, status, code) {
  await assert.rejects(promise, (error) => {
    assert.ok(error instanceof AllocationInputError);
    assert.equal(error.status, status);
    assert.equal(error.code, code);
    const publicError = String(error) + JSON.stringify(error);
    for (const hidden of [PLATFORM_TOKEN, FACILITIES_TOKEN, PRIVATE_TEXT]) assert.ok(!publicError.includes(hidden));
    assert.equal(error.cause, undefined);
    return true;
  });
}

async function ownedServer(t, respond) {
  const requests = [];
  const server = http.createServer((incoming, outgoing) => {
    incoming.on('error', () => {});
    outgoing.on('error', () => {});
    requests.push({ method: incoming.method, path: incoming.url, headers: incoming.headers });
    respond(incoming, outgoing);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => {
    server.closeAllConnections();
    server.close(resolve);
  }));
  return { requests, baseUrl: `http://127.0.0.1:${server.address().port}` };
}

function liveEnv(overrides = {}) {
  return {
    ALLOCATION_DATA_SOURCE: 'live', PLATFORM_BASE_URL: 'https://platform.invalid',
    PLATFORM_SERVICE_TOKEN: PLATFORM_TOKEN, FACILITIES_BASE_URL: 'https://facilities.invalid',
    FACILITIES_SERVICE_TOKEN: FACILITIES_TOKEN, ...overrides,
  };
}

test('the real loopback transport requests the four paths with separate Bearer credentials', async (t) => {
  const source = snapshots();
  const bodies = {
    '/api/scenarios': source.catalog,
    [`/api/scenarios/${source.platform.scenarioId}/sessions`]: source.platform,
    '/facilities/rooms': source.rooms, '/facilities/restrictions': source.restrictions,
  };
  const peer = await ownedServer(t, (incoming, outgoing) => {
    outgoing.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
    outgoing.end(JSON.stringify(bodies[incoming.url]));
  });
  const optionsSeen = [];
  const clients = createInputClientsFromEnv(liveEnv({ PLATFORM_BASE_URL: peer.baseUrl, FACILITIES_BASE_URL: peer.baseUrl }), {
    fetchImpl: (url, options) => { optionsSeen.push(options); return fetch(url, options); },
  });
  assert.equal(isLiveInputClients(clients), true);
  assert.equal(clients.platformClient.origin, peer.baseUrl);
  assert.equal(clients.platformClient.source, 'live');
  assert.equal(clients.facilitiesClient.source, 'live');
  assert.deepEqual(await clients.platformClient.getScenarioCatalog(), source.catalog);
  assert.deepEqual(await clients.platformClient.getScenarioSnapshot(source.platform.scenarioId), source.platform);
  assert.deepEqual(await clients.facilitiesClient.getRoomSnapshot(), { ...source.rooms, restrictions: [] });
  assert.deepEqual(peer.requests.map((item) => item.path).sort(), Object.keys(bodies).sort());
  for (const item of peer.requests) {
    assert.equal(item.method, 'GET');
    assert.equal(item.headers.authorization, `Bearer ${item.path.startsWith('/api/') ? PLATFORM_TOKEN : FACILITIES_TOKEN}`);
    assert.equal(item.headers.accept, 'application/json');
  }
  assert.ok(optionsSeen.every((options) => options.cache === 'no-store' && options.redirect === 'error'));
  assert.ok(optionsSeen.every((options) => options.signal instanceof AbortSignal));
  assert.equal(JSON.stringify(clients).includes(PLATFORM_TOKEN), false);
  assert.equal(JSON.stringify(clients).includes(peer.baseUrl), false);
});

test('rooms and restrictions are fetched concurrently and require the same facilities version', async () => {
  const source = snapshots();
  const pending = [];
  const client = facilities((url) => new Promise((resolve) => pending.push({ path: url.pathname, resolve })));
  const result = client.getRoomSnapshot();
  assert.equal(pending.length, 2);
  for (const entry of pending) entry.resolve(response(entry.path.endsWith('/rooms') ? source.rooms : source.restrictions));
  assert.equal((await result).facilitiesVersion, source.rooms.facilitiesVersion);
  const stale = facilities(async (url) => response(url.pathname.endsWith('/rooms')
    ? source.rooms : { ...source.restrictions, facilitiesVersion: 'changed-version' }));
  await assertError(stale.getRoomSnapshot(), 409, 'STALE_FACILITIES');
});

test('catalog accepts optional selected-session defaults and rejects ambiguous or oversized envelopes', async () => {
  const source = snapshots();
  const withDefault = structuredClone(source.catalog);
  withDefault.scenarios[0].affectedSessionId = 'S007';
  assert.deepEqual(await platform(async () => response(withDefault)).getScenarioCatalog(), withDefault);
  const invalid = [
    { ...source.catalog, mode: 'fixture' },
    { ...source.catalog, expected: [] },
    { mode: 'live', scenarios: [source.catalog.scenarios[0], source.catalog.scenarios[0]] },
    { mode: 'live', scenarios: [{ scenarioId: '../private', name: 'Invalid path' }] },
    { mode: 'live', scenarios: [{ scenarioId: 'scenario-1', name: ' ' }] },
    { mode: 'live', scenarios: Array.from({ length: 101 }, (_, index) => ({ scenarioId: `scenario-${index}`, name: 'Case' })) },
  ];
  for (const value of invalid) {
    await assertError(platform(async () => response(value)).getScenarioCatalog(), 502, 'DEPENDENCY_INVALID_RESPONSE');
  }
});

test('scenario identifiers are validated before any request and returned identities must match', async () => {
  const source = snapshots();
  let reads = 0;
  const client = platform(async () => { reads++; return response(source.platform); });
  for (const id of ['../private', 'id?query=1', '', null]) {
    await assertError(client.getScenarioSnapshot(id), 422, 'INVALID_INPUT');
  }
  assert.equal(reads, 0);
  await assertError(client.getScenarioSnapshot('scenario-other'), 502, 'DEPENDENCY_INVALID_RESPONSE');
  for (const change of [
    (value) => { value.mode = 'fixture'; },
    (value) => { delete value.sessions[0].requiredWorkingComputers; },
    (value) => { value.sessions.push(structuredClone(value.sessions[0])); },
    (value) => { value.expected = []; },
  ]) {
    const malformed = structuredClone(source.platform);
    change(malformed);
    await assertError(platform(async () => response(malformed)).getScenarioSnapshot(source.platform.scenarioId),
      502, 'DEPENDENCY_INVALID_RESPONSE');
  }
});

test('facility schemas reject fixture sources, duplicate IDs and missing room metadata', async () => {
  const source = snapshots();
  for (const change of [
    (value) => { value.rooms.mode = 'fixture'; },
    (value) => { value.restrictions.mode = 'fixture'; },
    (value) => { value.rooms.rooms.push(structuredClone(value.rooms.rooms[0])); },
    (value) => { delete value.rooms.rooms[0].usableComputers; },
    (value) => { value.restrictions.unknown = true; },
  ]) {
    const broken = structuredClone(source);
    change(broken);
    const client = facilities(async (url) => response(url.pathname.endsWith('/rooms') ? broken.rooms : broken.restrictions));
    await assertError(client.getRoomSnapshot(), 502, 'DEPENDENCY_INVALID_RESPONSE');
  }
});

test('HTTP failures distinguish missing allocation APIs, incomplete inputs and unknown scenarios without exposing response text', async () => {
  for (const status of [401, 403, 404, 422, 501, 409, 500]) {
    const client = platform(async () => new Response(PRIVATE_TEXT, { status }));
    await assertError(client.getScenarioCatalog(), status === 422 ? 422 : 503,
      status === 401 || status === 403 ? 'DEPENDENCY_AUTH_FAILED'
        : status === 404 ? 'DEPENDENCY_API_MISSING'
          : status === 422 ? 'DEPENDENCY_DATA_INCOMPLETE' : 'DEPENDENCY_UNAVAILABLE');
    await assertError(client.getScenarioSnapshot('scenario-1'), status === 404 ? 404 : status === 422 ? 422 : 503,
      status === 404 ? 'SCENARIO_NOT_FOUND'
        : status === 401 || status === 403 ? 'DEPENDENCY_AUTH_FAILED'
          : status === 422 ? 'DEPENDENCY_DATA_INCOMPLETE' : 'DEPENDENCY_UNAVAILABLE');
  }
});

test('either missing Facilities allocation resource identifies the provider without inventing an empty snapshot', async () => {
  const source = snapshots();
  for (const missingPath of ['/facilities/rooms', '/facilities/restrictions']) {
    const client = facilities(async (url) => url.pathname === missingPath
      ? new Response(PRIVATE_TEXT, { status: 404 })
      : response(url.pathname.endsWith('/rooms') ? source.rooms : source.restrictions));
    await assert.rejects(client.getRoomSnapshot(), (error) => {
      assert.equal(error.status, 503);
      assert.equal(error.code, 'DEPENDENCY_API_MISSING');
      assert.deepEqual(error.details, { provider: 'facilities' });
      assert.ok(!JSON.stringify(error).includes(PRIVATE_TEXT));
      return true;
    });
  }
});

test('upstream incomplete-data errors identify the service without exposing its response body', async () => {
  for (const [provider, read] of [
    ['platform', () => platform(async () => new Response(PRIVATE_TEXT, { status: 422 })).getScenarioCatalog()],
    ['facilities', () => facilities(async () => new Response(PRIVATE_TEXT, { status: 422 })).getRoomSnapshot()],
  ]) {
    await assert.rejects(read(), (error) => {
      assert.equal(error.status, 422);
      assert.equal(error.code, 'DEPENDENCY_DATA_INCOMPLETE');
      assert.deepEqual(error.details, { provider });
      assert.ok(!JSON.stringify(error).includes(PRIVATE_TEXT));
      return true;
    });
  }
});

test('schema diagnostics expose only known field paths, without source values, unknown keys, URLs or credentials', async () => {
  const source = snapshots();
  const broken = structuredClone(source.platform);
  delete broken.sessions[0].requiredWorkingComputers;
  broken.sessions[0].registeredStudents = PRIVATE_TEXT;
  broken[PRIVATE_TEXT] = 'https://private.example.test/secret';
  await assert.rejects(platform(async () => response(broken)).getScenarioSnapshot(source.platform.scenarioId), (error) => {
    assert.equal(error.code, 'DEPENDENCY_INVALID_RESPONSE');
    assert.equal(error.details.provider, 'platform');
    assert.deepEqual(error.details.fields.sort(), ['sessions.registeredStudents', 'sessions.requiredWorkingComputers']);
    for (const value of [PRIVATE_TEXT, PLATFORM_TOKEN, 'private.example.test']) assert.ok(!JSON.stringify(error).includes(value));
    return true;
  });
  const rooms = structuredClone(source.rooms);
  delete rooms.rooms[0].usableComputers;
  await assert.rejects(facilities(async (url) => response(url.pathname.endsWith('/rooms') ? rooms : source.restrictions)).getRoomSnapshot(), (error) => {
    assert.equal(error.code, 'DEPENDENCY_INVALID_RESPONSE');
    assert.deepEqual(error.details, { provider: 'facilities', fields: ['rooms.usableComputers'] });
    return true;
  });
});

test('malformed JSON, invalid UTF-8, wrong content types and absent bodies are protocol errors', async () => {
  for (const reply of [
    () => new Response(`{"private":"${PRIVATE_TEXT}"`, { headers: { 'content-type': 'application/json' } }),
    () => new Response(new Uint8Array([0xff]), { headers: { 'content-type': 'application/json' } }),
    () => new Response(JSON.stringify(snapshots().catalog), { headers: { 'content-type': 'text/plain' } }),
    () => new Response(null, { headers: { 'content-type': 'application/json' } }),
  ]) {
    await assertError(platform(async () => reply()).getScenarioCatalog(), 502, 'DEPENDENCY_INVALID_RESPONSE');
  }
});

test('response limits reject oversized declared and streamed bodies without reading unbounded data', async () => {
  const maximum = 5 * 1024 * 1024;
  const declared = platform(async () => new Response('{}', {
    headers: { 'content-type': 'application/json', 'content-length': String(maximum + 1) },
  }));
  await assertError(declared.getScenarioCatalog(), 502, 'DEPENDENCY_INVALID_RESPONSE');
  let cancelled = false;
  let pulls = 0;
  const streamed = platform(async () => new Response(new ReadableStream({
    pull(controller) { pulls++; controller.enqueue(new Uint8Array(2 * 1024 * 1024)); },
    cancel() { cancelled = true; },
  }), { headers: { 'content-type': 'application/json' } }));
  await assertError(streamed.getScenarioCatalog(), 502, 'DEPENDENCY_INVALID_RESPONSE');
  assert.equal(cancelled, true);
  assert.ok(pulls <= 4);
});

test('network failures remain sanitized and never trigger a fixture fallback', async () => {
  let calls = 0;
  const client = platform(async () => {
    calls++;
    const failure = new Error(`${PRIVATE_TEXT} ${PLATFORM_TOKEN}`);
    failure.status = 200;
    failure.code = 'SUCCESS';
    throw failure;
  });
  await assertError(client.getScenarioCatalog(), 503, 'DEPENDENCY_UNAVAILABLE');
  assert.equal(calls, 1);
});

test('redirects do not forward credentials to a second origin', async (t) => {
  const destination = await ownedServer(t, (incoming, outgoing) => outgoing.end('unexpected'));
  const redirecting = await ownedServer(t, (incoming, outgoing) => {
    outgoing.writeHead(302, { location: `${destination.baseUrl}/private` });
    outgoing.end();
  });
  await assertError(platform(fetch, { baseUrl: redirecting.baseUrl }).getScenarioCatalog(), 503, 'DEPENDENCY_UNAVAILABLE');
  assert.equal(redirecting.requests.length, 1);
  assert.equal(destination.requests.length, 0);
});

test('deadlines cover non-cooperative fetch and streamed JSON body reads', { timeout: 3000 }, async (t) => {
  let capturedSignal;
  const never = platform((url, options) => { capturedSignal = options.signal; return new Promise(() => {}); }, { timeoutMs: 15 });
  await assertError(never.getScenarioCatalog(), 504, 'DEPENDENCY_TIMEOUT');
  assert.equal(capturedSignal.aborted, true);
  const delayed = await ownedServer(t, (incoming, outgoing) => {
    outgoing.writeHead(200, { 'content-type': 'application/json' });
    outgoing.write('{"mode":"live",');
  });
  await assertError(platform(fetch, { baseUrl: delayed.baseUrl, timeoutMs: 40 }).getScenarioCatalog(),
    504, 'DEPENDENCY_TIMEOUT');
  assert.equal(delayed.requests.length, 1);
});

test('a failed facilities read aborts its sibling request instead of retaining its deadline', async () => {
  let siblingSignal;
  const client = facilities(async (url, options) => {
    if (url.pathname.endsWith('/rooms')) return new Response(PRIVATE_TEXT, { status: 401 });
    siblingSignal = options.signal;
    return new Promise(() => {});
  });
  await assertError(client.getRoomSnapshot(), 503, 'DEPENDENCY_AUTH_FAILED');
  assert.equal(siblingSignal.aborted, true);
});

test('a response arriving after a non-cooperative fetch times out has its body cancelled', { timeout: 1000 }, async () => {
  let resolveFetch;
  let signal;
  let cancelled = false;
  const client = platform((url, options) => {
    signal = options.signal;
    return new Promise((resolve) => { resolveFetch = resolve; });
  }, { timeoutMs: 5 });
  await assertError(client.getScenarioCatalog(), 504, 'DEPENDENCY_TIMEOUT');
  assert.equal(signal.aborted, true);
  resolveFetch(new Response(new ReadableStream({
    cancel() { cancelled = true; },
  }), { headers: { 'content-type': 'application/json' } }));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(cancelled, true);
});

test('an already-cancelled request performs no fetch and returns the controlled deadline error', async () => {
  const controller = new AbortController();
  controller.abort();
  let reads = 0;
  const client = platform(async () => { reads++; return response(snapshots().catalog); });
  await assertError(client.getScenarioCatalog({ signal: controller.signal }), 504, 'DEPENDENCY_TIMEOUT');
  assert.equal(reads, 0);
});

test('configuration rejects unsafe origins, credentials and timeouts with value-free errors', () => {
  for (const baseUrl of [
    'not-a-url', 'http://private.example', 'file:///private', 'https://user:password@platform.invalid',
    'https://platform.invalid/api', 'https://platform.invalid/?secret=1', 'https://platform.invalid/#secret',
  ]) {
    assert.throws(() => platform(fetch, { baseUrl }), (error) => !String(error).includes(baseUrl));
  }
  for (const serviceToken of [undefined, '', 'bad token', 'bad\r\ntoken', '\u007f']) {
    assert.throws(() => platform(fetch, { serviceToken }));
  }
  for (const timeoutMs of [0, -1, 10001, 1.5, '5']) assert.throws(() => platform(fetch, { timeoutMs }));
  for (const baseUrl of ['https://platform.invalid', 'http://localhost:4000', 'http://127.0.0.1:4000', 'http://[::1]:4000']) {
    assert.equal(platform(fetch, { baseUrl }).origin, new URL(baseUrl).origin);
  }
});

test('factory requires explicit complete live configuration and guards genuine class instances', () => {
  assert.equal(createInputClientsFromEnv({}), undefined);
  assert.equal(createInputClientsFromEnv({ ALLOCATION_DATA_SOURCE: 'fixture', PLATFORM_BASE_URL: 'invalid' }), undefined);
  const configured = liveEnv();
  const original = { ...configured };
  assert.equal(isLiveInputClients(createInputClientsFromEnv(configured, { fetchImpl: async () => response({}) })), true);
  assert.deepEqual(configured, original);
  assert.equal(isLiveInputClients(undefined), false);
  assert.equal(isLiveInputClients({ platformClient: { source: 'live' }, facilitiesClient: { source: 'live' } }), false);
  for (const key of ['PLATFORM_BASE_URL', 'PLATFORM_SERVICE_TOKEN', 'FACILITIES_BASE_URL', 'FACILITIES_SERVICE_TOKEN']) {
    const missing = liveEnv();
    delete missing[key];
    assert.throws(() => createInputClientsFromEnv(missing));
  }
  for (const value of ['', '0', '-1', '1.5', '10001', 'abc']) {
    assert.throws(() => createInputClientsFromEnv(liveEnv({ ALLOCATION_DEPENDENCY_TIMEOUT_MS: value })));
  }
  assert.throws(() => createInputClientsFromEnv(liveEnv({ ALLOCATION_DATA_SOURCE: 'automatic' })));
});

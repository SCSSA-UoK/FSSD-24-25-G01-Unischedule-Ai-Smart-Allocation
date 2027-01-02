const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { once } = require('node:events');
const {
  repositoryRoot, parseArgs, assertNodeVersion, dependencyProblems,
  createLaunchPlans, catalogueIdentity, assertPortFree,
} = require('../start-allocation.cjs');

test('default and explicit port options produce the same complete startup configuration', () => {
  assert.deepEqual(parseArgs([]), { demo: false, live: false, port: 3000, gatewayPort: 3100, allocationPort: 4001, help: false });
  assert.deepEqual(parseArgs(['--demo', '--port', '3400', '--gateway-port=3500', '--allocation-port', '4500']), {
    demo: true, live: false, port: 3400, gatewayPort: 3500, allocationPort: 4500, help: false,
  });
  assert.equal(parseArgs(['--help']).help, true);
});

test('invalid, duplicated, colliding and unknown options fail before starting processes', () => {
  for (const args of [
    ['--port'], ['--port', '0'], ['--port', '65536'], ['--port', '1.5'], ['--port', '-1'],
    ['--port', '1e3'], ['--port=3000=4000'], ['--port='], ['--port', '3000', '--port', '3001'],
    ['--gateway-port', '3000'], ['--allocation-port', '3100'], ['--demo=false'], ['--help=yes'], ['--unknown'], ['--demo', '--live'],
  ]) assert.throws(() => parseArgs(args));
});

test('Node requirement matches the frontend Vite dependency rather than only its major version', () => {
  for (const version of ['18.20.0', '20.19.0', '21.7.0', '22.0.0', '22.11.9', 'not-a-version']) {
    assert.throws(() => assertNodeVersion(version), /22\.12/);
  }
  for (const version of ['22.12.0', '22.21.0', '24.0.0', '26.13.0']) assert.doesNotThrow(() => assertNodeVersion(version));
});

test('missing dependencies print reproducible commands for their actual service folders', (t) => {
  const temporaryRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'allocation-start-test-'));
  t.after(() => {
    const resolved = path.resolve(temporaryRoot);
    assert.equal(path.dirname(resolved), path.resolve(os.tmpdir()));
    assert.ok(path.basename(resolved).startsWith('allocation-start-test-'));
    fs.rmSync(resolved, { recursive: true, force: true });
  });
  const missing = dependencyProblems(temporaryRoot);
  assert.equal(missing.length, 2);
  assert.match(missing[0], /ci --prefix services\/allocation-service/);
  assert.match(missing[1], /ci --prefix apps\/react-web/);
  for (const name of ['express', 'zod', 'dotenv', 'mongodb']) {
    const directory = path.join(temporaryRoot, 'services/allocation-service/node_modules', name);
    fs.mkdirSync(directory, { recursive: true });
    fs.writeFileSync(path.join(directory, 'package.json'), '{}');
  }
  const remaining = dependencyProblems(temporaryRoot);
  assert.equal(remaining.length, 1);
  assert.match(remaining[0], /apps\/react-web/);
});

test('normal launch uses direct Node entries with absolute working directories and preserves backend configuration', () => {
  const options = parseArgs(['--port', '3400', '--gateway-port', '3500', '--allocation-port', '4500']);
  const env = { ALLOCATION_PERSISTENCE: 'mongodb', ALLOCATION_MONGODB_URI: 'private-unit-sentinel', PATH: 'unit-path' };
  const original = { ...env };
  const [backend, frontend] = createLaunchPlans(options, { env });
  assert.equal(backend.cwd, path.join(repositoryRoot, 'services/allocation-service'));
  assert.deepEqual(backend.args, ['src/server.js']);
  assert.equal(backend.env.ALLOCATION_PORT, '4500');
  assert.equal(backend.env.ALLOCATION_PERSISTENCE, 'mongodb');
  assert.equal(backend.env.ALLOCATION_MONGODB_URI, 'private-unit-sentinel');
  assert.equal(frontend.cwd, path.join(repositoryRoot, 'apps/react-web'));
  assert.deepEqual(frontend.args, ['--import', 'tsx', 'server/dev.ts', '--host', '127.0.0.1', '--port', '3400']);
  assert.equal(frontend.env.ALLOCATION_API_URL, 'http://127.0.0.1:4500');
  assert.equal(frontend.env.GATEWAY_PORT, '3500');
  assert.equal(frontend.env.HOST, '127.0.0.1');
  assert.deepEqual(env, original);
});

test('demo launch excludes inherited service credentials and Node preloads without changing the parent environment', () => {
  const env = {
    PATH: 'unit-path', SystemRoot: 'unit-system', TEMP: 'unit-temp',
    ALLOCATION_DATA_SOURCE: 'live', ALLOCATION_PERSISTENCE: 'mongodb',
    ALLOCATION_MONGODB_URI: 'private-unit-sentinel', MONGODB_URI: 'private-unit-sentinel',
    PLATFORM_SERVICE_TOKEN: 'private-unit-sentinel', PLATFORM_VALIDATION_TOKEN: 'private-unit-sentinel',
    FACILITIES_SERVICE_TOKEN: 'private-unit-sentinel', NODE_OPTIONS: '--require private-unit-sentinel',
  };
  const original = { ...env };
  const [backend, frontend] = createLaunchPlans(parseArgs(['--demo']), { env });
  assert.equal(backend.args[0], path.join(repositoryRoot, 'tools/allocation-demo-backend.cjs'));
  for (const plan of [backend, frontend]) {
    assert.equal(JSON.stringify(plan).includes('private-unit-sentinel'), false);
    assert.equal(plan.env.PATH, 'unit-path');
    assert.equal(plan.env.SystemRoot, 'unit-system');
  }
  assert.equal(frontend.env.PLATFORM_API_URL, 'http://127.0.0.1:8081');
  assert.equal(frontend.env.ALLOCATION_API_TIMEOUT_MS, '20000');
  assert.equal(frontend.env.NODE_ENV, 'development');
  assert.deepEqual(env, original);
});

test('explicit live startup overrides an inherited fixture mode without exposing credentials to launch arguments', () => {
  const env = { ALLOCATION_DATA_SOURCE: 'fixture', PLATFORM_SERVICE_TOKEN: 'private-live-test-token' };
  const [backend] = createLaunchPlans(parseArgs(['--live']), { env });
  assert.equal(backend.env.ALLOCATION_DATA_SOURCE, 'live');
  assert.equal(backend.env.PLATFORM_SERVICE_TOKEN, 'private-live-test-token');
  assert.equal(backend.args.join(' ').includes('private-live-test-token'), false);
  assert.equal(env.ALLOCATION_DATA_SOURCE, 'fixture');
});

test('port preflight rejects an occupied port while leaving its existing listener running', async (t) => {
  const server = net.createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const port = server.address().port;
  await assert.rejects(assertPortFree(port), /unavailable/);
  assert.equal(server.listening, true);
});

test('readiness catalogue identity requires canonical source and unique valid scenario identifiers', () => {
  const catalogue = { mode: 'fixture', scenarios: [{ scenarioId: 'scenario-001', name: 'Direct room', affectedSessionId: 'S007' }] };
  assert.ok(catalogueIdentity(catalogue));
  const multiple = { ...catalogue, scenarios: [...catalogue.scenarios, { scenarioId: 'scenario-002', name: 'Swap', affectedSessionId: 'S001' }] };
  assert.equal(catalogueIdentity(multiple), catalogueIdentity({ ...multiple, scenarios: [...multiple.scenarios].reverse() }));
  for (const value of [
    {}, { ...catalogue, mode: 'unknown' }, { ...catalogue, scenarios: [catalogue.scenarios[0], catalogue.scenarios[0]] },
    { ...catalogue, scenarios: [{ scenarioId: '../private', name: 'Invalid' }] },
  ]) assert.equal(catalogueIdentity(value), null);
});

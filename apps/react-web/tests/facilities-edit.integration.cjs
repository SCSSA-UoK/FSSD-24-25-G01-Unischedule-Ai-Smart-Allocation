const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const net = require('node:net');
const { chromium, expect } = require('@playwright/test');
const { MongoClient } = require('../../../services/facilities-service/node_modules/mongoose').mongo;

const mongod = process.env.FACILITIES_TEST_MONGOD;
const root = path.resolve(__dirname, '../../..');
const frontend = path.join(root, 'apps/react-web');
const backend = path.join(root, 'services/facilities-service');

async function freePort() {
  const server = net.createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  await new Promise(resolve => server.close(resolve));
  return port;
}

async function ready(probe) {
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    try { if (await probe()) return; } catch {}
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw new Error('Isolated test service did not become ready.');
}

function start(command, args, cwd, env = process.env) {
  return spawn(command, args, { cwd, env, windowsHide: true, stdio: 'ignore' });
}

async function stop(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const exited = new Promise(resolve => child.once('exit', resolve));
  child.kill();
  await exited;
}

test('Facilities CRUD persists in local MongoDB and deletion fails closed outside confirmed synthetic references', { skip: !mongod, timeout: 120000 }, async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'facilities-edit-'));
  const mongoPort = await freePort();
  const facilitiesPort = await freePort();
  const gatewayPort = await freePort();
  const websitePort = await freePort();
  const fixturePort = await freePort();
  const uri = `mongodb://127.0.0.1:${mongoPort}`;
  const dbName = 'facilities_test_edit';
  const backendUrl = `http://127.0.0.1:${facilitiesPort}/api/facilities`;
  const website = `http://127.0.0.1:${websitePort}`;
  const env = { ...process.env, NODE_ENV: 'development', FACILITIES_EDIT_ENABLED: '1', FACILITIES_MONGODB_URI: uri, FACILITIES_DB: dbName, FACILITIES_PORT: String(facilitiesPort), FACILITIES_API_URL: `http://127.0.0.1:${facilitiesPort}`, GATEWAY_PORT: String(gatewayPort), FACILITIES_REFERENCE_FIXTURE_URL: `http://127.0.0.1:${fixturePort}` };
  const mongo = start(mongod, ['--bind_ip', '127.0.0.1', '--port', String(mongoPort), '--dbpath', directory, '--logpath', path.join(directory, 'mongo.log')], directory);
  const fixture = start(process.execPath, ['scripts/reference-fixture.cjs', String(fixturePort)], backend, env);
  let service, competingService, frontendProcess, browser, client;
  const id = 'local:test A1';
  const seeds = [
    { _id: id, id: 'directory-A', code: 'TEST A1', name: 'Synthetic room', building: 'TEST', floor: '', capacity: null, type: null, status: 'Unknown', equipment: [], notes: 'Keep this note', privateMetadata: { reference: 'keep' } },
    { _id: 'isolated:B', id: 'directory-B', code: 'TEST B2', name: 'Other room', building: 'TEST', capacity: null, status: 'Unknown', equipment: [] },
    { _id: 'isolated:room A/3', id: 'directory-C', code: 'TEST A3', name: 'Encoded slash room', building: 'TEST', capacity: null, status: 'Unknown', equipment: [] },
  ];
  async function startBackend() {
    service = start(process.execPath, ['src/server.js'], backend, env);
    await ready(async () => (await fetch(backendUrl)).ok);
  }
  try {
    client = new MongoClient(uri, { directConnection: true, serverSelectionTimeoutMS: 1000 });
    await ready(async () => { await client.db(dbName).command({ ping: 1 }); return true; });
    const collection = client.db(dbName).collection('facilities');
    await collection.insertMany(seeds);
    await startBackend();
    const editUrl = `${backendUrl}/${encodeURIComponent(id)}`;
    const put = body => fetch(editUrl, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    assert.equal((await put({ code: 'test-b 2' })).status, 409);
    for (const capacity of [-1, 0, 1.5, '25']) assert.equal((await put({ capacity })).status, 400);
    assert.equal((await put({ _id: 'changed' })).status, 400);
    assert.equal((await put({ id: 'changed' })).status, 400);
    assert.equal((await put({ capacity: null })).status, 200);
    assert.equal((await fetch(editUrl, { method: 'DELETE' })).status, 503);
    assert.equal((await (await fetch(editUrl)).json())._id, id);
    assert.equal((await fetch(`${backendUrl}/unknown`)).status, 404);
    const otherUrl = `${backendUrl}/${encodeURIComponent(seeds[1]._id)}`;
    const otherPut = body => fetch(otherUrl, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const post = body => fetch(backendUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    assert.equal((await post({ code: 'test-b2', name: 'Duplicate', building: 'TEST' })).status, 409);
    assert.equal((await post({ code: 'Invalid', name: 'Invalid', building: 'TEST', capacity: -1 })).status, 400);
    assert.equal((await post({ code: 'Invalid' })).status, 400);
    const duplicateCreate = await Promise.all([post({ code: 'TEST D4', name: 'Concurrent', building: 'TEST' }), post({ code: 'test-d4', name: 'Concurrent', building: 'TEST' })]);
    assert.deepEqual(duplicateCreate.map(response => response.status).sort(), [201, 409]);
    const competingPort = await freePort();
    competingService = start(process.execPath, ['src/server.js'], backend, { ...env, FACILITIES_PORT: String(competingPort) });
    const competingUrl = `http://127.0.0.1:${competingPort}/api/facilities`;
    await ready(async () => (await fetch(competingUrl)).ok);
    const parallel = await Promise.all([post({ code: 'TEST E5', name: 'Concurrent', building: 'TEST' }), fetch(competingUrl, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: 'test-e5', name: 'Concurrent', building: 'TEST' }),
    })]);
    assert.deepEqual(parallel.map(response => response.status).sort(), [201, 409]);
    await stop(competingService);
    const collision = await Promise.all([put({ code: 'TEST C3' }), otherPut({ code: 'test-c 3' })]);
    assert.deepEqual(collision.map(response => response.status).sort(), [200, 409]);
    assert.equal((await put({ code: seeds[0].code })).status, 200);
    assert.equal((await otherPut({ code: seeds[1].code })).status, 200);

    frontendProcess = start(process.execPath, ['--import', 'tsx', 'server/dev.ts', '--host', '127.0.0.1', '--port', String(websitePort)], frontend, env);
    await ready(async () => (await fetch(`${website}/api/facilities`)).headers.get('X-Facilities-Edit-Enabled') === 'true');
    for (const origin of [backendUrl, `http://127.0.0.1:${gatewayPort}/api/facilities`, `${website}/api/facilities`]) {
      for (const seed of [seeds[0], seeds[2]]) {
        const response = await fetch(`${origin}/${encodeURIComponent(seed._id)}`);
        assert.equal(response.status, 200);
        assert.equal((await response.json())._id, seed._id);
        assert.equal(response.headers.get('X-Facilities-Edit-Enabled'), 'true');
      }
      assert.equal((await fetch(`${origin}/${encodeURIComponent(seeds[0].id)}`)).status, 404);
    }
    const gatewayPut = body => fetch(`${website}/api/facilities/${encodeURIComponent(id)}`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    assert.equal((await gatewayPut({ code: 'TEST-B2' })).status, 409);
    assert.equal((await gatewayPut({ capacity: -7 })).status, 400);
    assert.equal((await fetch(`${website}/api/facilities/${encodeURIComponent(id)}`, { method: 'DELETE' })).status, 503);
    browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || 'chrome' });
    const page = await browser.newPage();
    await page.goto(`${website}/facilities`);
    const open = () => page.getByRole('button', { name: 'View details for TEST A1' }).click();
    const encodedDetail = page.waitForResponse(response => response.request().method() === 'GET' && response.url().endsWith(`/api/facilities/${encodeURIComponent(id)}`));
    await open();
    const detailResponse = await encodedDetail;
    assert.equal(detailResponse.status(), 200);
    assert.equal((await detailResponse.json())._id, id);
    const detail = page.getByRole('dialog');
    await expect(detail.getByRole('button', { name: 'Delete' })).toBeEnabled();
    await detail.getByRole('button', { name: 'Edit', exact: true }).click();
    await detail.getByLabel('Seating capacity (if confirmed)').fill('42');
    let release;
    const waiting = new Promise(resolve => { release = resolve; });
    await page.route('**/api/facilities/*', async route => { await waiting; await route.fulfill({ status: 503, json: { message: 'Synthetic failure' } }); });
    await detail.getByRole('button', { name: 'Save changes' }).click();
    await expect(detail.getByRole('button', { name: 'Saving...' })).toBeDisabled();
    release();
    await expect(detail.getByRole('alert')).toContainText('Synthetic failure');
    await expect(detail.getByLabel('Seating capacity (if confirmed)')).toHaveValue('42');
    await page.unroute('**/api/facilities/*');
    await detail.getByRole('button', { name: 'Save changes' }).click();
    await expect(detail).toContainText('42 seats');
    await expect(detail).toContainText(id);
    await expect(detail).toContainText('directory-A');
    await expect(detail).toContainText('Keep this note');
    await detail.getByRole('button', { name: 'Close facility details' }).click();
    await expect(page.getByRole('listitem').filter({ hasText: 'TEST A1' })).toContainText('42 seats');
    await page.route(`**/api/facilities/${encodeURIComponent(id)}`, route => route.fulfill({ status: 502, json: { message: 'The backend must be restarted.' } }));
    await open();
    await expect(detail.getByRole('alert')).toContainText('The backend must be restarted.');
    await page.unroute(`**/api/facilities/${encodeURIComponent(id)}`);
    await detail.getByRole('button', { name: 'Retry' }).click();
    await expect(detail).toContainText('42 seats');
    await expect(detail.getByRole('button', { name: 'Edit', exact: true })).toBeEnabled();
    await page.reload();
    await open();
    await expect(detail).toContainText('42 seats');
    await expect(detail).toContainText(id);
    await stop(service);
    await startBackend();
    await page.reload();
    await open();
    await expect(detail).toContainText('42 seats');
    await expect(detail).toContainText(id);
    assert.deepEqual(await collection.findOne({ _id: id }), { ...seeds[0], capacity: 42, normalizedRoomCode: 'testa1' });
    await detail.getByRole('button', { name: 'Close facility details' }).click();
    // Register through the browser while an active filter hides the new record.
    await page.getByLabel('Search rooms').fill('A1');
    await page.getByRole('button', { name: '+ Register Room' }).click();
    await detail.getByLabel('Room code').fill('TEST FREE');
    await detail.getByLabel('Room name').fill('Synthetic free room');
    await detail.getByLabel('Building', { exact: true }).fill('TEST');
    await detail.getByLabel('Notes (optional)').fill('Created through UI');
    await detail.getByRole('button', { name: 'Register Room', exact: true }).click();
    await expect(detail).toContainText('Synthetic free room');
    await expect(detail).toContainText('Created through UI');
    const created = await collection.findOne({ code: 'TEST FREE' });
    assert.ok(created._id && created.id && created._id !== created.id && created.id !== created.code);
    assert.equal(created.capacity, null);
    await detail.getByRole('button', { name: 'Close facility details' }).click();
    await expect(page.getByText('Current filters hide this room.', { exact: false })).toBeVisible();
    await page.getByRole('button', { name: 'Clear filters' }).first().click();
    await page.getByRole('button', { name: 'View details for TEST FREE' }).click();
    await detail.getByRole('button', { name: 'Edit', exact: true }).click();
    await detail.getByLabel('Seating capacity (if confirmed)').fill('42');
    await detail.getByRole('button', { name: 'Save changes' }).click();
    await expect(detail).toContainText('42 seats');
    await expect(detail).toContainText(created._id);
    await expect(detail).toContainText(created.id);
    await page.reload();
    await page.getByRole('button', { name: 'View details for TEST FREE' }).click();
    await expect(detail).toContainText('42 seats');
    await stop(service);
    await startBackend();
    await page.reload();
    await page.getByRole('button', { name: 'View details for TEST FREE' }).click();
    await expect(detail).toContainText('42 seats');
    await expect(detail).toContainText(created._id);
    assert.deepEqual(await collection.findOne({ _id: created._id }), { ...created, capacity: 42 });
    let deletes = 0;
    page.on('request', request => { if (request.method() === 'DELETE') deletes++; });
    await detail.getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(detail).toContainText('TEST FREE');
    await expect(detail).toContainText('Synthetic free room');
    await detail.getByRole('button', { name: 'Cancel', exact: true }).click();
    assert.equal(deletes, 0);
    await detail.getByRole('button', { name: 'Delete', exact: true }).click();
    await detail.getByRole('button', { name: 'Confirm delete' }).click();
    await expect(detail).not.toBeVisible();
    assert.equal(deletes, 1);
    await expect(page.getByRole('button', { name: 'View details for TEST FREE' })).toHaveCount(0);
    await page.reload();
    await expect(page.getByRole('button', { name: 'View details for TEST A1' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'View details for TEST FREE' })).toHaveCount(0);
    assert.equal(await collection.findOne({ _id: created._id }), null);
    assert.equal((await fetch(`${backendUrl}/${encodeURIComponent(created._id)}`)).status, 404);

    for (const [code, message] of [['TEST REFERENCED', 'active reference'], ['TEST INCONCLUSIVE', 'inconclusive']]) {
      const response = await post({ code, name: 'Synthetic blocked room', building: 'TEST' });
      assert.equal(response.status, 201);
      const room = await response.json();
      await page.reload();
      await page.getByRole('button', { name: `View details for ${code}` }).click();
      await detail.getByRole('button', { name: 'Delete', exact: true }).click();
      await detail.getByRole('button', { name: 'Confirm delete' }).click();
      await expect(detail.getByRole('alert')).toContainText(message);
      assert.ok(await collection.findOne({ _id: room._id }));
      await detail.getByRole('button', { name: 'Close facility details' }).click();
    }
    await stop(fixture);
    assert.equal((await fetch(editUrl, { method: 'DELETE' })).status, 503);
    await stop(service);
    service = start(process.execPath, ['src/server.js'], backend, { ...env, FACILITIES_REFERENCE_FIXTURE_URL: '' });
    await ready(async () => (await fetch(backendUrl)).ok);
    const unavailable = await fetch(editUrl, { method: 'DELETE' });
    assert.equal(unavailable.status, 503);
    assert.match((await unavailable.json()).message, /Platform has no authoritative/);
    // The service's own restriction remains effective even against the enabled development gateway.
    await stop(service);
    service = start(process.execPath, ['src/server.js'], backend, { ...env, FACILITIES_EDIT_ENABLED: '0' });
    await ready(async () => (await fetch(backendUrl)).ok);
    assert.equal((await gatewayPut({ capacity: 99 })).status, 403);
    assert.equal((await put({ capacity: 99 })).status, 403);
    assert.equal((await post({ code: 'NEVER WRITE', name: 'Never', building: 'TEST' })).status, 403);
    assert.equal((await fetch(editUrl, { method: 'DELETE' })).status, 403);
    await page.reload();
    await open();
    await expect(detail.getByRole('button', { name: 'Edit', exact: true })).toBeDisabled();
    assert.equal((await collection.findOne({ _id: id })).capacity, 42);
  } finally {
    await browser?.close();
    await stop(frontendProcess);
    await stop(competingService);
    await stop(fixture);
    await stop(service);
    await client?.close();
    await stop(mongo);
    const safeDirectory = path.resolve(directory);
    if (path.dirname(safeDirectory) === path.resolve(os.tmpdir()) && path.basename(safeDirectory).startsWith('facilities-edit-')) fs.rmSync(safeDirectory, { recursive: true, force: true });
  }
});

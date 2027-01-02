// Optional integration test. Never accept a database URL or reuse an existing server.
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { createRequire } = require('node:module');
const { createReferenceFixture } = require('../../services/facilities-service/scripts/reference-fixture.cjs');
const { createApp } = require('../../services/facilities-service/src/app');
const { facilitiesSource, publicationFor } = require('./facilities-check.cjs');
const { createFixture } = require('./fixture.cjs');
const { FacilitiesSnapshotClient } = require('../../services/allocation-service/src/clients/live-input-clients');
const { generateDirectCandidates } = require('../../services/allocation-service/src/services/generate-direct-candidates');
const mongoose = createRequire(require.resolve('../../services/facilities-service/package.json'))('mongoose');

async function bind(server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return server.address().port;
}

test('isolated MongoDB CRUD and authenticated synthetic publication', async () => {
  const cached = path.join(os.homedir(), '.cache', 'mongodb-binaries', 'mongod-x64-win32-7.0.24.exe');
  const executable = process.env.FACILITIES_TEST_MONGOD || (fs.existsSync(cached) ? cached : 'mongod');
  const probe = net.createServer();
  const port = await bind(probe);
  await new Promise(resolve => probe.close(resolve));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'unischedule-outage-'));
  const servers = [];
  async function serve(server) {
    servers.push(server);
    return 'http://127.0.0.1:' + await bind(server);
  }
  const child = spawn(executable, ['--bind_ip', '127.0.0.1', '--port', String(port), '--dbpath', dir,
    '--logpath', path.join(dir, 'mongo.log')], { windowsHide: true, stdio: 'ignore' });
  const closed = new Promise(resolve => child.once('close', resolve));
  const connection = mongoose.createConnection();
  try {
    await once(child, 'spawn');
    await connection.openUri('mongodb://127.0.0.1:' + port, {
      dbName: 'facilities_test_room_outage', directConnection: true, serverSelectionTimeoutMS: 15000,
    });
    const db = connection.db;
    const { parsed } = await db.admin().command({ getCmdLineOpts: 1 });
    assert.equal(path.resolve(parsed.storage.dbPath), dir);
    assert.equal((await db.admin().serverStatus()).pid, child.pid);
    const referenceFixtureUrl = await serve(createReferenceFixture());
    const directory = await serve(require('node:http').createServer(createApp({ db, editEnabled: true, referenceFixtureUrl })));
    async function request(method, id, body, status = 200) {
      const response = await fetch(directory + '/api/facilities' + (id ? '/' + encodeURIComponent(id) : ''), {
        method, redirect: 'error', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
      });
      assert.equal(response.status, status, method);
      return response.json();
    }
    const fields = { code: 'TEST FREE', name: 'Outage test', building: 'TEST' };
    const room = await request('POST', null, fields, 201);
    assert.equal((await request('GET', room._id)).capacity, null);
    await request('PUT', room._id, { capacity: 80, equipment: ['projector'] });
    assert.equal((await request('GET', room._id)).capacity, 80);
    await request('DELETE', room._id);
    await request('GET', room._id, undefined, 404);
    const referenced = await request('POST', null, { ...fields, code: 'TEST REFERENCED' }, 201);
    await request('DELETE', referenced._id, undefined, 409);

    const fixture = createFixture();
    await db.collection('allocation_publications').insertOne(publicationFor(fixture));
    const serviceToken = randomUUID();
    const provider = facilitiesSource('origin/feature/facilities-allocation-api');
    const baseUrl = await serve(require('node:http').createServer(provider.createApp({ db, serviceToken })));
    const facilitiesClient = new FacilitiesSnapshotClient({ baseUrl, serviceToken });
    const { scenarioId, scenarioRevision, constraints, timezone, sessions } = fixture;
    const platformClient = { async getScenarioSnapshot() {
      return { mode: 'live', scenarioId, scenarioRevision, constraints, timezone, sessions };
    } };
    const result = await generateDirectCandidates(fixture.request, { facilitiesClient, platformClient });
    assert.deepEqual(result.candidates.map(c => c.moves[0].toRoomId), ['A11201']);
  } finally {
    for (const server of servers) { server.closeAllConnections(); server.close(); }
    await connection.close();
    child.kill();
    await closed;
    fs.rmSync(dir, { recursive: true, maxRetries: 5 });
  }
});

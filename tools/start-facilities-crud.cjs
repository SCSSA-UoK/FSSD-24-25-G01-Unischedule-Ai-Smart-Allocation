const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { spawn } = require('node:child_process');
const { createHash, randomUUID } = require('node:crypto');

const root = path.resolve(__dirname, '..');
const backendDir = path.join(root, 'services/facilities-service');
const frontendDir = path.join(root, 'apps/react-web');
const projectKey = createHash('sha256').update(root.toLowerCase()).digest('hex').slice(0, 12);
const runFile = path.join(os.tmpdir(), `unischedule-facilities-${projectKey}.json`);
const stopFile = `${runFile}.stop`;
const ports = { website: 3000, gateway: 3100, facilities: 4402, fixture: 4405, mongo: 27018 };
const mongoUri = `mongodb://127.0.0.1:${ports.mongo}`;
const url = port => `http://127.0.0.1:${port}`;

function parseArgs(args) {
  const options = { db: 'facilities_test_crud_manual', reuseMongo: false, help: false, stop: false };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--reuse-mongo') options.reuseMongo = true;
    else if (arg === '--stop') options.stop = true;
    else if (arg === '--help') options.help = true;
    else if (arg === '--db') options.db = args[++i];
    else if (arg === '--mongod') options.mongod = args[++i];
    else throw new Error(`Unknown option ${arg}. Run npm run dev:facilities-crud -- --help.`);
  }
  if (!/^facilities_test_[A-Za-z0-9_-]+$/.test(options.db ?? '')) throw new Error('Use an isolated facilities_test_* database name.');
  if (options.reuseMongo && !args.includes('--db')) throw new Error('Specify --db facilities_test_* explicitly when reusing MongoDB.');
  return options;
}

function readRun() {
  try { return JSON.parse(fs.readFileSync(runFile, 'utf8')); } catch { return null; }
}

async function requestStop() {
  const run = readRun();
  if (!run?.token) { console.log('No Facilities CRUD starter is registered.'); return; }
  fs.writeFileSync(stopFile, run.token, 'utf8');
  console.log('Stop requested for the Facilities CRUD starter. An externally reused MongoDB instance stays running.');
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    if (readRun()?.token !== run.token) { console.log('Facilities CRUD services stopped.'); return; }
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw new Error('The starter did not acknowledge the stop request. Check its terminal before starting another mode.');
}

async function assertPortFree(port) {
  await new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', () => reject(new Error(`Port ${port} is occupied. Stop the existing project mode before starting this one. No existing process was stopped.`)));
    server.listen(port, '127.0.0.1', () => server.close(resolve));
  });
}

function cleanEnvironment() {
  // Explicit local service origins take precedence over any existing .env settings.
  return {
    ...process.env, NODE_ENV: 'development', FACILITIES_EDIT_ENABLED: '1',
    FACILITIES_MONGODB_URI: mongoUri, FACILITIES_PORT: String(ports.facilities),
    FACILITIES_API_URL: url(ports.facilities), FACILITIES_REFERENCE_FIXTURE_URL: url(ports.fixture),
    GATEWAY_PORT: String(ports.gateway), HOST: '127.0.0.1', PORT: String(ports.website),
  };
}

async function readJson(target) {
  const response = await fetch(target, { redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(1500) });
  const data = await response.json().catch(() => null);
  return { response, data };
}

async function verifyRoomReads() {
  const origins = [ports.facilities, ports.gateway, ports.website].map(port => url(port));
  const lists = await Promise.all(origins.map(origin => readJson(`${origin}/api/facilities`)));
  for (const { response, data } of lists) {
    if (!response.ok || !Array.isArray(data) || response.headers.get('X-Facilities-Edit-Enabled') !== 'true'
        || response.headers.get('X-Facilities-Reference-Mode') !== 'fixture') throw new Error('A directory endpoint did not identify itself as the writable isolated fixture mode.');
  }
  const ids = lists[0].data.map(room => room._id).sort();
  if (lists.some(({ data }) => JSON.stringify(data.map(room => room._id).sort()) !== JSON.stringify(ids))) throw new Error('The Facilities service, gateway and website are serving different directories.');
  // Prefer the legacy synthetic identity with a colon and space if it is present.
  const id = ids.includes('local:test A1') ? 'local:test A1' : ids[0];
  const missing = `startup-probe:${randomUUID()}`;
  for (const origin of origins) {
    const absent = await readJson(`${origin}/api/facilities/${encodeURIComponent(missing)}`);
    if (absent.response.status !== 404 || absent.data?.message !== 'Room not found.') throw new Error('A room detail route is missing or outdated.');
    if (id) {
      const detail = await readJson(`${origin}/api/facilities/${encodeURIComponent(id)}`);
      if (!detail.response.ok || detail.data?._id !== id || detail.response.headers.get('X-Facilities-Edit-Enabled') !== 'true') throw new Error(`Room details are not working (HTTP ${detail.response.status}).`);
    }
  }
  return ids.length;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) { console.log('npm run dev:facilities-crud [-- --reuse-mongo --db facilities_test_name] [-- --mongod path]\nStop: npm run stop:facilities-crud'); return; }
  if (options.stop) { requestStop(); return; }
  for (const port of [ports.website, ports.gateway, ports.facilities, ports.fixture]) await assertPortFree(port);
  if (!options.reuseMongo) await assertPortFree(ports.mongo);
  const { MongoClient } = require(path.join(backendDir, 'node_modules/mongoose')).mongo;
  const env = { ...cleanEnvironment(), FACILITIES_DB: options.db };
  const children = [];
  let stopping = false, failure = '', ownedMongo, mongoClient;
  const token = randomUUID();
  try {
    fs.writeFileSync(runFile, JSON.stringify({ pid: process.pid, token, database: options.db }), { encoding: 'utf8', flag: 'wx' });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    throw new Error(`A Facilities CRUD starter is already registered. Run npm run stop:facilities-crud first. If it crashed, verify its process and ports are stopped before removing ${runFile}.`);
  }
  const handleStop = () => { stopping = true; };
  process.on('SIGINT', handleStop);
  process.on('SIGTERM', handleStop);
  function watchStop() {
    try { if (fs.readFileSync(stopFile, 'utf8') === token) stopping = true; } catch {}
  }
  const stopPoll = setInterval(watchStop, 250);
  function launch(name, command, args, cwd, ipc = false) {
    const child = spawn(command, args, { cwd, env, windowsHide: true, stdio: ipc ? ['ignore', 'inherit', 'inherit', 'ipc'] : ['ignore', 'inherit', 'inherit'] });
    children.push({ child, name, ipc });
    child.on('error', () => { if (!stopping) { failure = `${name} could not start.`; stopping = true; } });
    child.on('exit', () => { if (!stopping) { failure = `${name} stopped unexpectedly.`; stopping = true; } });
    return child;
  }
  async function waitFor(name, probe, timeout = 30000) {
    let last = '';
    const deadline = Date.now() + timeout;
    while (!stopping && Date.now() < deadline) {
      try { return await probe(); } catch (error) { last = error.message; }
      await new Promise(resolve => setTimeout(resolve, 250));
    }
    throw new Error(failure || (stopping ? 'Startup stopped.' : `${name} did not become ready. ${last}`));
  }
  async function terminate({ child, ipc }) {
    if (child.exitCode !== null || child.signalCode !== null) return;
    const exited = new Promise(resolve => child.once('exit', resolve));
    if (ipc && child.connected) child.send({ type: 'unischedule:stop' }, () => {});
    else child.kill();
    await Promise.race([exited, new Promise(resolve => setTimeout(resolve, 2500))]);
    if (child.exitCode === null && child.signalCode === null) child.kill();
  }
  try {
    if (!options.reuseMongo) {
      const cached = path.join(os.homedir(), '.cache', 'mongodb-binaries', 'mongod-x64-win32-7.0.24.exe');
      const executable = options.mongod ?? process.env.FACILITIES_TEST_MONGOD ?? (fs.existsSync(cached) ? cached : 'mongod');
      const dataDir = path.join(os.tmpdir(), `unischedule-facilities-${projectKey}-${options.db}`);
      fs.mkdirSync(dataDir, { recursive: true });
      ownedMongo = launch('Local MongoDB', executable, ['--bind_ip', '127.0.0.1', '--port', String(ports.mongo), '--dbpath', dataDir, '--logpath', path.join(dataDir, 'mongo.log')], dataDir);
      console.log(`Local MongoDB data directory: ${dataDir}`);
    }
    await waitFor('Local MongoDB', async () => {
      const client = new MongoClient(mongoUri, { directConnection: true, serverSelectionTimeoutMS: 1000 });
      try {
        await client.connect();
        const hello = await client.db(options.db).command({ hello: 1 });
        if (hello.setName || hello.msg === 'isdbgrid' || hello.isWritablePrimary !== true) throw new Error('The local MongoDB must be a writable standalone instance.');
        mongoClient = client;
        return true;
      } catch (error) {
        await client.close().catch(() => {});
        throw error;
      }
    });
    launch('Reference fixture', process.execPath, ['scripts/reference-fixture.cjs', String(ports.fixture)], backendDir);
    await waitFor('Reference fixture', async () => {
      const fixtureId = randomUUID();
      const query = new URLSearchParams({ facilityId: `facility:${fixtureId}`, directoryId: `room:${fixtureId}`, roomCode: 'TEST FREE' });
      const { response, data } = await readJson(`${url(ports.fixture)}/reference-check?${query}`);
      if (!response.ok || data?.fixture !== true || data.state !== 'unreferenced' || data.complete !== true) throw new Error('Unexpected synthetic reference response.');
      return true;
    });
    launch('Facilities backend', process.execPath, ['src/server.js'], backendDir);
    await waitFor('Facilities backend', async () => {
      const { response, data } = await readJson(`${url(ports.facilities)}/api/facilities`);
      if (!response.ok || !Array.isArray(data) || response.headers.get('X-Facilities-Edit-Enabled') !== 'true') throw new Error('The isolated backend is not writable.');
      return true;
    });
    launch('React frontend and gateway', process.execPath, ['--import', 'tsx', 'server/dev.ts', '--host', '127.0.0.1', '--port', String(ports.website)], frontendDir, true);
    const count = await waitFor('Facilities directory and details', verifyRoomReads);
    console.log(`Isolated CRUD mode ready: ${url(ports.website)}/facilities (${count} rooms, database ${options.db}).`);
    console.log('Stop with Ctrl+C or npm run stop:facilities-crud from another repository terminal.');
    while (!stopping) await new Promise(resolve => setTimeout(resolve, 250));
    if (failure) throw new Error(failure);
  } finally {
    stopping = true;
    clearInterval(stopPoll);
    for (const entry of [...children].reverse()) if (entry.child !== ownedMongo) await terminate(entry);
    if (ownedMongo && ownedMongo.exitCode === null && ownedMongo.signalCode === null) {
      try { await mongoClient?.db('admin').command({ shutdown: 1 }, { timeoutMS: 2000 }); } catch {}
      await terminate({ child: ownedMongo });
    }
    await mongoClient?.close();
    if (readRun()?.token === token) fs.rmSync(runFile, { force: true });
    try { if (fs.readFileSync(stopFile, 'utf8') === token) fs.rmSync(stopFile, { force: true }); } catch {}
  }
}

main().catch(error => { console.error(error.message || 'Facilities CRUD startup failed.'); process.exitCode = 1; });

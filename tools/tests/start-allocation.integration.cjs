const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const { randomUUID } = require('node:crypto');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { startAllocation, parseArgs, assertPortFree } = require('../start-allocation.cjs');
const { checkAllocation } = require('../check-allocation.cjs');

async function isolatedOptions() {
  const reservations = [];
  try {
    for (let index = 0; index < 3; index++) {
      const server = net.createServer();
      await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
      reservations.push(server);
    }
    const ports = reservations.map(server => server.address().port);
    return parseArgs(['--demo', '--port', String(ports[0]), '--gateway-port', String(ports[1]), '--allocation-port', String(ports[2])]);
  } finally { await Promise.all(reservations.map(server => new Promise(resolve => server.close(resolve)))); }
}

test('a real isolated demo starts, searches through Vite/gateway and releases all owned ports', { timeout: 60000 }, async t => {
  const options = await isolatedOptions();
  const controller = new AbortController();
  const running = await startAllocation(options, { signal: controller.signal });
  t.after(() => running.stop());
  const report = await checkAllocation({ port: options.port, allocationPort: options.allocationPort });
  assert.equal(report.ok, true);
  assert.ok(report.results.find(item => item.name.startsWith('Saved history') && item.state === 'OPTIONAL'));
  const origin = `http://127.0.0.1:${options.port}`;
  const catalogue = await (await fetch(`${origin}/allocation/api/scenarios`)).json();
  assert.equal(catalogue.mode, 'fixture');
  assert.equal(catalogue.scenarios.length, 7);
  const choice = catalogue.scenarios.find(item => item.scenarioId === 'scenario-direct-001');
  const scenario = await (await fetch(`${origin}/allocation/api/scenarios/${choice.scenarioId}`)).json();
  const response = await fetch(`${origin}/allocation/api/candidates`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
      scenarioId: scenario.scenarioId, scenarioRevision: scenario.scenarioRevision,
      affectedSessionId: choice.affectedSessionId, allowedMoveCount: 0,
    }),
  });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('x-allocation-persistence'), 'disabled');
  const result = await response.json();
  assert.equal(result.validationStatus, 'pending');
  assert.equal(result.mode, 'fixture');
  assert.equal(result.candidates[0].moves[0].toRoomId, 'HALL_A');
  controller.abort();
  assert.deepEqual(await running.closed, { error: null });
  for (const port of [options.port, options.gatewayPort, options.allocationPort]) await assertPortFree(port);
});

test('cancelling a partially started stack leaves none of its ports occupied', { timeout: 60000 }, async () => {
  const options = await isolatedOptions();
  const controller = new AbortController();
  const pending = startAllocation(options, { signal: controller.signal });
  const timer = setTimeout(() => controller.abort(), 250);
  try { await assert.rejects(pending, /cancelled/); }
  finally { clearTimeout(timer); controller.abort(); }
  for (const port of [options.port, options.gatewayPort, options.allocationPort]) await assertPortFree(port);
});

test('the normal backend entry accepts only the owned shutdown message and exits cleanly', { timeout: 10000 }, async t => {
  const options = await isolatedOptions();
  const serverFile = path.resolve(__dirname, '../../services/allocation-service/src/server.js');
  const envFile = path.join(os.tmpdir(), `allocation-unused-config-${randomUUID()}.env`);
  assert.equal(fs.existsSync(envFile), false);
  const script = `require(${JSON.stringify(serverFile)}).startServer({env:{ALLOCATION_PORT:${JSON.stringify(String(options.allocationPort))},ALLOCATION_PERSISTENCE:'disabled',ALLOCATION_DATA_SOURCE:'fixture'},envFile:${JSON.stringify(envFile)}}).catch(()=>{process.exitCode=1;});`;
  const child = spawn(process.execPath, ['-e', script], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
  t.after(() => { if (child.exitCode === null && child.signalCode === null) child.kill(); });
  const exited = once(child, 'exit');
  let output = '';
  child.stderr.on('data', chunk => { output += chunk.toString(); });
  const health = `http://127.0.0.1:${options.allocationPort}/health`;
  const deadline = Date.now() + 5000;
  let ready = false;
  while (Date.now() < deadline) {
    try { ready = (await fetch(health, { signal: AbortSignal.timeout(200) })).status === 200; } catch {}
    if (ready) break;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  assert.equal(ready, true, 'The isolated normal backend should become ready without database configuration.');
  child.send({ type: 'unrelated-parent-message' });
  assert.equal((await fetch(health)).status, 200);
  child.send({ type: 'unischedule:stop' });
  assert.deepEqual(await exited, [0, null]);
  assert.equal(output, '');
  await assertPortFree(options.allocationPort);
});

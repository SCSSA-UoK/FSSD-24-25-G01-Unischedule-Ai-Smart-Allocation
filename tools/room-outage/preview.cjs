// Local Allocation and Operations. Keep unrelated APIs and external connections disabled.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const { once } = require('node:events');
const { createRequire } = require('node:module');
const { createHash } = require('node:crypto');
const web = path.resolve(__dirname, '../../apps/react-web');
const fromWeb = createRequire(path.join(web, 'package.json'));
const id = createHash('sha256').update(web).digest('hex').slice(0, 16);
const pipe = process.platform === 'win32' ? '\\\\.\\pipe\\outage-' + id
  : path.join(require('node:os').tmpdir(), 'outage-' + id + '.sock');

async function listen(server, port) {
  server.listen(port, '127.0.0.1');
  await once(server, 'listening');
}

async function browserCheck(url) {
  const { chromium, expect } = fromWeb('@playwright/test');
  const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || 'chrome' });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    await page.goto(url);
    await expect(page.getByLabel('Affected session', { exact: true })).toHaveValue('OUTAGE_TARGET');
    await page.screenshot({ path: 'docs/evidence/room-outage-before.png', fullPage: true });
    const search = page.waitForResponse(r => r.url().endsWith('/allocation/api/candidates'));
    await page.getByRole('button', { name: 'Find rooms', exact: true }).click();
    const result = await (await search).json();
    assert.deepEqual(result.candidates.map(c => c.moves[0].toRoomId), ['A11201']);
    await page.getByRole('button', { name: 'Compare options', exact: true }).click();
    await expect(page.getByTestId('candidate-cost')).toHaveText('12');
    await page.getByRole('button', { name: 'Request Platform validation', exact: true }).click();
    await expect(page.getByTestId('validation-assessment')).toContainText('Platform validation: valid');
    await page.screenshot({ path: 'docs/evidence/room-outage-allocation.png', fullPage: true });
  } finally { await browser.close(); }
}

async function preview({ allocation, platform, facilities, result, reassess }, dist) {
  const check = process.argv.includes('--check');
  const express = fromWeb('express');
  const { require: load } = fromWeb('tsx/cjs/api');
  const { createApp } = load(path.join(web, 'server/app.ts'), __filename);
  process.env.ALLOCATION_API_URL = allocation.origin;
  const { createPreviewOperations } = require('./operations-check.cjs');
  const operations = await createPreviewOperations(result, { reassess });
  const fixture = result.before.direct;
  const closure = fixture.restrictions[0];
  const html = fs.readFileSync(path.join(dist, 'index.html'), 'utf8').replace('<body>',
    '<body><aside style="background:#fff2bc;color:#372908;padding:8px;text-align:center">Synthetic TEST-CS-301 · Facilities test publication · Mock Agent and Platform · <a href="/operations">Operations</a> · <a href="/allocation">Allocation</a></aside>');
  const app = express();
  app.use((_req, res, next) => {
    res.set('Content-Security-Policy', "connect-src 'self'; form-action 'none'; frame-ancestors 'none'");
    next();
  });
  app.use('/assets', express.static(path.join(dist, 'assets')));
  app.get(['/allocation', '/operations'], (req, res) => {
    const { assignments, applicationCount } = operations.snapshot();
    const rows = assignments.map((session, index) => {
      const original = fixture.sessions[index];
      return session.sessionId + ' · ' + fixture.roomLabels[original.roomId] + ' → ' + fixture.roomLabels[session.roomId];
    });
    const guide = req.path === '/operations' ? `
      <details><summary>Show report values and steps</summary>
      Admin → Switch Dev JWT · Type: Room maintenance · Scenario ID: <code>${fixture.scenarioId}</code> · Revision: 0<br>
      Session ID: <code>${fixture.request.affectedSessionId}</code> · Room ID: <code>${closure.roomId}</code> ·
      11 Jan 2027, 09:00–12:00 Colombo · Description: <code>${closure.reason}</code><br>
      Create → Sync Constraints → Start AI Investigation (mock) → Refresh → Approvals &amp; Apply → Notifications
      </details>
      <a href="/allocation" target="_blank" rel="noopener">Check applied simulation copy in a new tab</a>`
      : '<div id="outage-copy">Applied changes: ' + applicationCount + ' · ' + rows.join(' · ') + '</div>';
    res.set('Cache-Control', 'no-store').send(html.replace('</aside>', guide + '</aside>'));
  });
  app.use('/outage', (req, res, next) => {
    const host = '127.0.0.1:' + req.socket.localPort;
    if (req.headers.host !== host || (req.headers.origin && req.headers.origin !== 'http://' + host)) {
      return res.sendStatus(403);
    }
    next();
  }, express.json({ limit: '100kb' }));
  // Never attach the fixed test scenario to an unrelated disruption.
  app.post('/outage/operations/disruptions', (req, res, next) => {
    const body = req.body || {};
    if (body.type !== 'room_maintenance' || body.scenarioId !== fixture.scenarioId ||
        body.scenarioRevision !== 0 || body.roomId !== closure.roomId ||
        body.startAt !== closure.startAt || body.endAt !== closure.endAt ||
        body.description !== closure.reason ||
        JSON.stringify(body.affectedSessionIds) !== JSON.stringify(result.affectedSessionIds)) {
      return res.status(422).json({ message: 'Use the TEST-CS-301 maintenance fixture at revision 0. See the outage guide.' });
    }
    next();
  });
  app.use('/outage', operations.app);
  const gateway = createApp();
  app.use((req, res) => {
    if (!/^\/allocation\/api\/(scenarios(\/room-outage-2027-01-11-direct)?|candidates|score|validate|room-swaps)$/.test(req.path)) {
      return res.status(404).send('Only the synthetic Allocation and Operations demo is enabled.');
    }
    gateway(req, res);
  });
  const server = require('node:http').createServer(app);
  const control = net.createServer();
  try {
    if (!check) {
      control.listen(pipe);
      await once(control, 'listening');
    }
    try { await listen(server, check ? 0 : 3000); }
    catch (error) {
      if (error.code !== 'EADDRINUSE') throw error;
      await listen(server, 3460);
    }
    const url = 'http://127.0.0.1:' + server.address().port + '/allocation';
    const catalogue = await fetch(url + '/api/scenarios');
    assert.equal((await catalogue.json()).scenarios[0].scenarioId, 'room-outage-2027-01-11-direct');
    console.log('Synthetic explorer', url, '\nAllocation', allocation.origin,
      '\nFacilities source', facilities.origin, '\nPlatform double', platform.origin);
    if (check) {
      await browserCheck(url);
      await require('./operations-browser.cjs').checkOperations(fromWeb('@playwright/test'), url, operations.snapshot);
      await allocation.close();
      const unavailable = await fetch(url + '/api/scenarios');
      assert.equal(unavailable.status, 502);
      assert.equal((await unavailable.json()).code, 'ALLOCATION_UNAVAILABLE');
      console.log('PASS browser proposal and disconnected Allocation gateway check');
    } else {
      console.log('Stop with npm.cmd run stop:room-outage-demo');
      await new Promise(resolve => {
        process.once('SIGINT', resolve);
        process.once('SIGTERM', resolve);
        control.on('connection', socket => {
          socket.setTimeout(2000, () => socket.destroy());
          socket.once('data', data => {
            socket.end();
            if (data.toString() === 'stop') resolve();
          });
        });
      });
    }
  } finally {
    control.close();
    server.closeAllConnections();
    server.close();
  }
}

async function main() {
  if (process.argv.includes('--stop')) {
    const socket = net.connect(pipe);
    await once(socket, 'connect');
    socket.end('stop');
    return;
  }
  const dist = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'outage-web-'));
  try {
    await fromWeb('vite').build({
      root: web, mode: 'allocation-contract', envDir: false,
      define: { 'import.meta.env.VITE_OPERATIONS_API_URL': JSON.stringify('/outage') },
      build: { outDir: dist, emptyOutDir: false },
    });
    await require('./allocation-check.cjs').runAllocationCheck({
      rounds: 1, preview: stack => preview(stack, dist),
    });
  } finally {
    fs.rmSync(dist, { recursive: true, maxRetries: 5 });
  }
}

main().catch(error => {
  console.error(error.code === 'EADDRINUSE' ? 'Preview already running or both ports busy.' : error.message);
  process.exitCode = 1;
});

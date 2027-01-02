const path = require('node:path');
const net = require('node:net');
const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { tmpdir } = require('node:os');
const root = path.resolve(__dirname, '../../../..');
const { startLiveContractPeers } = require(path.join(root, 'services/allocation-service/src/tests/support/live-contract-peers.cjs'));
const { startLiveAllocationProcess } = require(path.join(root, 'services/allocation-service/src/tests/support/live-allocation-process.cjs'));

async function unusedPort() {
  const server = net.createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
}

async function startBrowserContractStack() {
  const peers = await startLiveContractPeers();
  let backend;
  let web;
  let finished = false;
  let output = '';
  async function close() {
    if (web && !finished) {
      if (process.platform === 'win32') {
        await new Promise(resolve => {
          const killer = spawn('taskkill.exe', ['/PID', String(web.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
          killer.once('exit', resolve); killer.once('error', resolve);
        });
      } else web.kill('SIGTERM');
      await Promise.race([new Promise(resolve => web.once('exit', resolve)), new Promise(resolve => setTimeout(resolve, 2000))]);
    }
    await backend?.close();
    await peers.close();
  }
  try {
    backend = await startLiveAllocationProcess(peers);
    const port = await unusedPort();
    const operatingEnvironment = {};
    for (const [name, value] of Object.entries(process.env)) {
      if (['path', 'systemroot', 'windir', 'comspec', 'temp', 'tmp', 'tmpdir', 'home', 'userprofile', 'appdata', 'localappdata', 'pathext'].includes(name.toLowerCase())) operatingEnvironment[name] = value;
    }
    web = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts', '--port', String(port)], {
      cwd: path.join(root, 'apps/react-web'), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...operatingEnvironment, NODE_ENV: 'production', HOST: '127.0.0.1',
        FRONTEND_ENV_FILE: path.join(tmpdir(), `allocation-contract-no-env-${randomUUID()}`),
        ALLOCATION_API_URL: backend.origin, ALLOCATION_API_TIMEOUT_MS: '5000', PLATFORM_API_URL: peers.platformUrl },
    });
    web.once('exit', () => { finished = true; });
    web.stdout.on('data', chunk => { output += chunk.toString(); });
    web.stderr.on('data', chunk => { output += chunk.toString(); });
    const url = `http://127.0.0.1:${port}`;
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline && !finished) {
      try {
        const response = await fetch(`${url}/allocation/api/scenarios`, { signal: AbortSignal.timeout(1000) });
        const data = await response.json();
        if (response.ok && data.mode === 'live' && response.headers.get('x-allocation-data-source') === 'live') {
          return { url, peers, backend, close, get output() { return output; } };
        }
      } catch {}
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw Error('The owned live-contract browser stack did not become ready.');
  } catch (error) { await close(); throw error; }
}

module.exports = { startBrowserContractStack };

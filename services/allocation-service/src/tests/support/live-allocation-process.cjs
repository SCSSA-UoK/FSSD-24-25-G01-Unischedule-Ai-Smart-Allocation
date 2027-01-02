const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');

function systemEnvironment() {
  const allowed = new Set(['path', 'systemroot', 'windir', 'comspec', 'temp', 'tmp', 'tmpdir', 'home', 'userprofile',
    'appdata', 'localappdata', 'pathext', 'lang', 'lc_all', 'number_of_processors']);
  return Object.fromEntries(Object.entries(process.env).filter(([key]) => allowed.has(key.toLowerCase())));
}

async function unusedPort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      server.close((error) => error ? reject(error) : resolve(port));
    });
  });
}

async function startLiveAllocationProcess(peers, { startupTimeoutMs = 10000 } = {}) {
  const port = await unusedPort();
  const serviceDirectory = path.resolve(__dirname, '../../..');
  const serverFile = path.join(serviceDirectory, 'src/server.js');
  const missingEnvFile = path.join(__dirname, `.missing-contract-${randomUUID()}.env`);
  if (fs.existsSync(missingEnvFile)) throw new Error('The isolated test environment path must not exist.');
  const entry = `require(${JSON.stringify(serverFile)}).startServer({envFile:${JSON.stringify(missingEnvFile)}})`
    + '.catch(()=>{console.error("Owned live contract Allocation process failed to start.");process.exitCode=1;});';
  const child = spawn(process.execPath, ['-e', entry], {
    cwd: serviceDirectory, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    env: {
      ...systemEnvironment(), ALLOCATION_PORT: String(port), ALLOCATION_DATA_SOURCE: 'live',
      ALLOCATION_PERSISTENCE: 'disabled', ALLOCATION_DEPENDENCY_TIMEOUT_MS: '2000',
      PROJECT_TIMEZONE: 'Asia/Colombo',
      PLATFORM_BASE_URL: peers.platformUrl, PLATFORM_SERVICE_TOKEN: peers.credentials.platformToken,
      FACILITIES_BASE_URL: peers.facilitiesUrl, FACILITIES_SERVICE_TOKEN: peers.credentials.facilitiesToken,
      PLATFORM_VALIDATION_BASE_URL: peers.platformUrl, PLATFORM_VALIDATION_TOKEN: peers.credentials.platformToken,
      PLATFORM_VALIDATION_TIMEOUT_MS: '2000', ALLOCATION_REFERENCE_PLATFORM_URL: peers.platformUrl,
      ALLOCATION_REFERENCE_TIMEOUT_MS: '2000',
    },
  });
  let output = '';
  let finished = false;
  let exitCode;
  let resolveExit;
  const exited = new Promise((resolve) => { resolveExit = resolve; });
  child.stdout.on('data', (chunk) => { output += chunk.toString(); });
  child.stderr.on('data', (chunk) => { output += chunk.toString(); });
  child.once('error', () => { finished = true; resolveExit(); });
  child.once('exit', (code) => { finished = true; exitCode = code; resolveExit(); });
  const waitForExit = (milliseconds) => finished ? Promise.resolve(true) : new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), milliseconds);
    exited.then(() => { clearTimeout(timer); resolve(true); });
  });
  let closing;
  function close() {
    if (closing) return closing;
    closing = (async () => {
      if (finished) return;
      if (child.connected) { try { child.send({ type: 'unischedule:stop' }, () => {}); } catch {} }
      if (!await waitForExit(4000)) {
        child.kill('SIGTERM');
        if (!await waitForExit(2000)) {
          child.kill('SIGKILL');
          if (!await waitForExit(2000)) throw new Error('The owned live contract Allocation process did not stop.');
        }
      }
    })();
    return closing;
  }
  const origin = `http://127.0.0.1:${port}`;
  try {
    const deadline = Date.now() + startupTimeoutMs;
    while (Date.now() < deadline) {
      if (finished) throw new Error('The owned live contract Allocation process exited before becoming ready.');
      try {
        const response = await fetch(`${origin}/health`, { signal: AbortSignal.timeout(300), redirect: 'error' });
        const body = await response.json();
        if (response.status === 200 && body.service === 'allocation-service' && body.status === 'ok') {
          return { origin, port, close, get output() { return output; }, get exitCode() { return exitCode; } };
        }
      } catch {}
      await new Promise((resolve) => setTimeout(resolve, 30));
    }
    throw new Error('The owned live contract Allocation process did not become ready within the deadline.');
  } catch (error) {
    await close();
    throw error;
  }
}

module.exports = { startLiveAllocationProcess };

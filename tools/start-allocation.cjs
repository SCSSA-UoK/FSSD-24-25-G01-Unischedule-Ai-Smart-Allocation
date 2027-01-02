const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const { spawn } = require('node:child_process');

const repositoryRoot = path.resolve(__dirname, '..');
const defaults = { demo: false, live: false, port: 3000, gatewayPort: 3100, allocationPort: 4001, help: false };
const portFlags = { '--port': 'port', '--gateway-port': 'gatewayPort', '--allocation-port': 'allocationPort' };
const npmCommand = process.platform === 'win32' ? 'npm.cmd' : 'npm';

class SetupError extends Error {}

function assertNodeVersion(version = process.versions.node) {
  const match = /^(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/.exec(version);
  if (!match || Number(match[1]) < 22 || Number(match[1]) === 22 && Number(match[2]) < 12) {
    throw new SetupError('Node.js 22.12 or newer is required. Check node --version.');
  }
}

function parseArgs(args) {
  const options = { ...defaults };
  const seen = new Set();
  for (let index = 0; index < args.length; index++) {
    const separator = args[index].indexOf('=');
    const flag = separator < 0 ? args[index] : args[index].slice(0, separator);
    const inline = separator < 0 ? undefined : args[index].slice(separator + 1);
    if (seen.has(flag)) throw new SetupError('Specify each startup option only once.');
    seen.add(flag);
    if (flag === '--demo' || flag === '--live' || flag === '--help') {
      if (inline !== undefined) throw new SetupError('The --demo, --live and --help options do not take a value.');
      options[flag.slice(2)] = true;
    } else if (Object.hasOwn(portFlags, flag)) {
      const raw = inline ?? args[++index];
      if (typeof raw !== 'string' || !/^\d+$/.test(raw) || Number(raw) < 1 || Number(raw) > 65535) {
        throw new SetupError('Each port must be a whole number from 1 to 65535.');
      }
      options[portFlags[flag]] = Number(raw);
    } else {
      throw new SetupError('Unknown startup option. Run npm run dev:allocation -- --help.');
    }
  }
  if (options.demo && options.live) throw new SetupError('Choose --live or --demo, never both.');
  if (new Set([options.port, options.gatewayPort, options.allocationPort]).size !== 3) {
    throw new SetupError('Frontend, gateway and Allocation ports must be different.');
  }
  return options;
}

function dependencyProblems(root = repositoryRoot) {
  const groups = [
    { directory: 'services/allocation-service', name: 'Allocation', packages: ['express', 'zod', 'dotenv', 'mongodb'] },
    { directory: 'apps/react-web', name: 'React frontend', packages: ['tsx', 'vite', '@vitejs/plugin-react', 'react', 'react-dom', 'react-router-dom', 'lucide-react', 'express', 'dotenv'] },
  ];
  return groups.filter((group) => group.packages.some((name) => !fs.existsSync(path.join(root, group.directory, 'node_modules', name, 'package.json'))))
    .map((group) => `${group.name} dependencies are missing. From the repository root run: ${npmCommand} ci --prefix ${group.directory}`);
}

function demoEnvironment(env) {
  const safe = {};
  // Keep operating-system settings required to run Node/esbuild, without service credentials.
  const allowed = new Set(['path', 'systemroot', 'windir', 'comspec', 'temp', 'tmp', 'tmpdir', 'home', 'userprofile',
    'appdata', 'localappdata', 'pathext', 'lang', 'lc_all', 'term', 'force_color', 'no_color', 'number_of_processors']);
  for (const [key, value] of Object.entries(env)) if (allowed.has(key.toLowerCase())) safe[key] = value;
  return safe;
}

function createLaunchPlans(options, { repoRoot = repositoryRoot, env = process.env } = {}) {
  const common = options.demo ? demoEnvironment(env) : { ...env };
  return [
    {
      name: 'Allocation backend',
      args: [options.demo ? path.join(repoRoot, 'tools/allocation-demo-backend.cjs') : 'src/server.js'],
      cwd: path.join(repoRoot, 'services/allocation-service'),
      env: { ...common, ALLOCATION_PORT: String(options.allocationPort), ...(options.live ? { ALLOCATION_DATA_SOURCE: 'live' } : {}) },
    },
    {
      name: 'React frontend and gateway', args: ['--import', 'tsx', 'server/dev.ts', '--host', '127.0.0.1', '--port', String(options.port)],
      cwd: path.join(repoRoot, 'apps/react-web'),
      env: {
        ...common, ALLOCATION_API_URL: `http://127.0.0.1:${options.allocationPort}`,
        GATEWAY_PORT: String(options.gatewayPort), PORT: String(options.port), HOST: '127.0.0.1',
        ...(options.demo ? { PLATFORM_API_URL: 'http://127.0.0.1:8081', ALLOCATION_API_TIMEOUT_MS: '20000', NODE_ENV: 'development' } : {}),
      },
    },
  ];
}

async function assertPortFree(port) {
  await new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', () => reject(new SetupError(`Port ${port} is unavailable. Stop the process using it or select different ports; this starter will not reuse or stop another server.`)));
    server.listen(port, '127.0.0.1', () => server.close(resolve));
  });
}

function catalogueIdentity(value) {
  if (!value || typeof value !== 'object' || !['fixture', 'live'].includes(value.mode)
      || !Array.isArray(value.scenarios) || value.scenarios.length > 100
      || !value.scenarios.every((item) => item && typeof item === 'object'
        && typeof item.scenarioId === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$/.test(item.scenarioId)
        && typeof item.name === 'string' && item.name.trim().length > 0
        && (item.affectedSessionId === undefined || typeof item.affectedSessionId === 'string'
          && /^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$/.test(item.affectedSessionId)))
      || new Set(value.scenarios.map((item) => item.scenarioId)).size !== value.scenarios.length) return null;
  const scenarios = value.scenarios.map(({ scenarioId, name, affectedSessionId }) => ({ scenarioId, name, affectedSessionId }))
    .sort((first, second) => first.scenarioId < second.scenarioId ? -1 : first.scenarioId > second.scenarioId ? 1 : 0);
  return JSON.stringify({ mode: value.mode, scenarios });
}

async function waitForReadiness(options, { signal, timeoutMs }) {
  const deadline = Date.now() + timeoutMs;
  let reason = 'The backend or frontend did not start listening.';
  const backend = `http://127.0.0.1:${options.allocationPort}`;
  const frontend = `http://127.0.0.1:${options.port}`;
  const gateway = `http://127.0.0.1:${options.gatewayPort}`;
  async function read(url, remaining) {
    const response = await fetch(url, { redirect: 'error', cache: 'no-store', signal: AbortSignal.any([signal, AbortSignal.timeout(Math.max(1, Math.min(options.live ? 10000 : 1000, remaining)))]) });
    if (!response.ok) {
      let code;
      try { code = (await response.json()).code; } catch {}
      throw new SetupError(`A required readiness endpoint returned HTTP ${response.status}${typeof code === 'string' && /^[A-Z_]{1,100}$/.test(code) ? ` (${code})` : ''}.`);
    }
    if (!/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type') || '')) throw new SetupError('A readiness endpoint did not return JSON.');
    if (options.live && url.endsWith('/allocation/scenarios')) {
      if (response.headers.get('x-allocation-data-source') !== 'live') throw new SetupError('The live profile did not receive live input provenance. No fixture fallback is allowed.');
      if (response.headers.get('x-allocation-validation-configured') !== 'true') throw new SetupError('Configure the matching Platform validation origin and server-only validation credential before starting the live profile.');
    }
    return response.json();
  }
  while (Date.now() < deadline && !signal.aborted) {
    try {
      const remaining = deadline - Date.now();
      const [health, direct, throughGateway, throughFrontend] = await Promise.all([
        read(`${backend}/health`, remaining), read(`${backend}/allocation/scenarios`, remaining),
        read(`${gateway}/allocation/api/scenarios`, remaining), read(`${frontend}/allocation/api/scenarios`, remaining),
      ]);
      const identity = catalogueIdentity(direct);
      if (health?.service !== 'allocation-service' || health.status !== 'ok') reason = 'The Allocation health response did not identify this service.';
      else if (!identity || catalogueIdentity(throughGateway) !== identity || catalogueIdentity(throughFrontend) !== identity) reason = 'The backend, gateway and frontend scenario catalogues did not match.';
      else if (options.demo && (direct.mode !== 'fixture' || direct.scenarios.length === 0)) reason = 'The isolated demo did not return a populated fixture catalogue.';
      else if (options.live && direct.mode !== 'live') reason = 'The live profile cannot use fixture scenarios.';
      else {
        if (options.live && direct.scenarios.length) {
          // This read also requires verified rooms and matching restrictions through the live adapters.
          await read(`${backend}/allocation/scenarios/${direct.scenarios[0].scenarioId}`, deadline - Date.now());
        }
        return;
      }
    } catch (error) {
      if (signal.aborted) break;
      reason = error instanceof SetupError ? error.message : 'A required local service is not reachable yet.';
    }
    await new Promise((resolve) => {
      const timer = setTimeout(done, 200);
      function done() { clearTimeout(timer); signal.removeEventListener('abort', done); resolve(); }
      signal.addEventListener('abort', done, { once: true });
      if (signal.aborted) done();
    });
  }
  if (signal.aborted) throw new SetupError('Allocation startup was cancelled.');
  throw new SetupError(`Startup checks did not pass. ${reason} Check your branch, ports and service configuration, or use --demo for the isolated fixture demo.`);
}

function waitForChildExit(entry, timeoutMs) {
  if (entry.finished) return Promise.resolve(true);
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), timeoutMs);
    entry.closed.then(() => { clearTimeout(timer); resolve(true); });
  });
}

async function stopOwnedChild(entry) {
  if (!entry.finished && entry.child.connected) {
    try { entry.child.send({ type: 'unischedule:stop' }, () => {}); } catch {}
    if (await waitForChildExit(entry, 3000)) return;
  }
  if (process.platform === 'win32') {
    if (!entry.finished && entry.child.pid) {
      await new Promise((resolve) => {
        // Only a still-running child created by this starter and its descendants are targeted.
        const killer = spawn('taskkill.exe', ['/PID', String(entry.child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
        const timer = setTimeout(() => { try { killer.kill(); } catch {} resolve(); }, 2000);
        const done = () => { clearTimeout(timer); resolve(); };
        killer.once('error', done);
        killer.once('exit', done);
      });
    }
  } else if (entry.child.pid) {
    try { process.kill(-entry.child.pid, 'SIGTERM'); } catch (error) { if (error.code !== 'ESRCH') throw error; }
  }
  if (!await waitForChildExit(entry, 1500)) {
    if (process.platform === 'win32') entry.child.kill('SIGKILL');
    else { try { process.kill(-entry.child.pid, 'SIGKILL'); } catch (error) { if (error.code !== 'ESRCH') throw error; } }
    if (!await waitForChildExit(entry, 1500)) {
      throw new SetupError(`Owned development process ${entry.child.pid} did not stop. Close that process before restarting.`);
    }
  }
}

async function startAllocation(options, { repoRoot = repositoryRoot, signal, startupTimeoutMs = 45000 } = {}) {
  assertNodeVersion();
  // Validate programmatic callers with the same constraints as the CLI.
  parseArgs([...(options.demo ? ['--demo'] : []), ...(options.live ? ['--live'] : []), '--port', String(options.port), '--gateway-port', String(options.gatewayPort), '--allocation-port', String(options.allocationPort)]);
  if (!Number.isInteger(startupTimeoutMs) || startupTimeoutMs < 1) throw new SetupError('Startup timeout must be a positive integer.');
  const problems = dependencyProblems(repoRoot);
  if (problems.length) throw new SetupError(problems.join('\n'));
  if (signal?.aborted) throw new SetupError('Allocation startup was cancelled.');
  for (const port of [options.port, options.gatewayPort, options.allocationPort]) await assertPortFree(port);
  if (signal?.aborted) throw new SetupError('Allocation startup was cancelled.');

  const owned = [];
  const controller = new AbortController();
  let stopping;
  let lastError = null;
  let rejectFailure;
  const failure = new Promise((resolve, reject) => { rejectFailure = reject; });
  let resolveClosed;
  const closed = new Promise((resolve) => { resolveClosed = resolve; });
  const onAbort = () => { void stop(); };
  function stop() {
    if (stopping) return stopping;
    controller.abort();
    signal?.removeEventListener('abort', onAbort);
    stopping = (async () => {
      const outcomes = await Promise.allSettled(owned.map(stopOwnedChild));
      if (outcomes.some((outcome) => outcome.status === 'rejected')) lastError ??= new SetupError('An owned development process could not be stopped cleanly.');
      resolveClosed({ error: lastError });
    })();
    return stopping;
  }
  function childFailed(name) {
    if (stopping) return;
    lastError = new SetupError(`${name} stopped before the stack was shut down. Check its terminal output and installed dependencies.`);
    rejectFailure(lastError);
    void stop();
  }
  try {
    for (const plan of createLaunchPlans(options, { repoRoot })) {
      const child = spawn(process.execPath, plan.args, { cwd: plan.cwd, env: plan.env, windowsHide: true, stdio: ['inherit', 'inherit', 'inherit', 'ipc'], detached: process.platform !== 'win32' });
      let resolveChild;
      const entry = { child, finished: false, closed: new Promise((resolve) => { resolveChild = resolve; }) };
      owned.push(entry);
      child.once('error', () => { entry.finished = true; resolveChild(); childFailed(plan.name); });
      child.once('exit', () => { entry.finished = true; resolveChild(); childFailed(plan.name); });
    }
    signal?.addEventListener('abort', onAbort, { once: true });
    if (signal?.aborted) void stop();
    console.log(options.demo ? 'Starting isolated Allocation fixture demo (no MongoDB required)…' : options.live ? 'Starting Allocation with authenticated live providers…' : 'Starting Allocation with your normal service configuration…');
    await Promise.race([waitForReadiness(options, { signal: controller.signal, timeoutMs: startupTimeoutMs }), failure]);
    if (controller.signal.aborted) throw new SetupError('Allocation startup was cancelled.');
    const url = `http://127.0.0.1:${options.port}/allocation`;
    console.log(`Allocation is ready: ${url}`);
    console.log('Keep this terminal open. Press Ctrl+C to stop these processes. Restart after pulling code or changing configuration.');
    if (options.demo) console.log('Imported Platform records need Platform on port 8081. Saved history/analytics need optional MongoDB storage; unavailable panels are expected in this demo.');
    return { url, stop, closed };
  } catch (error) {
    await stop();
    throw error instanceof SetupError ? error : new SetupError('The Allocation stack could not start. Check the required folders and installed dependencies.');
  }
}

function help() {
  console.log(`Usage: ${npmCommand} run dev:allocation -- [--demo | --live] [--port 3000] [--gateway-port 3100] [--allocation-port 4001]

--demo            Isolated fixture backend, with no MongoDB or root .env loading.
--live            Require live providers and configured Platform validation; never use fixtures.
Without either    Use the normal Allocation backend configuration.
--help            Show this help without starting services.

Install service and frontend dependencies first, from the repository root:
  ${npmCommand} ci --prefix services/allocation-service
  ${npmCommand} ci --prefix apps/react-web

All three ports must be free. This starter does not reuse existing servers.
The starter runs without source watching; restart it after pulling code.`);
}

if (require.main === module) {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  process.once('SIGINT', cancel);
  process.once('SIGTERM', cancel);
  (async () => {
    const options = parseArgs(process.argv.slice(2));
    if (options.help) { help(); return; }
    const running = await startAllocation(options, { signal: controller.signal });
    const outcome = await running.closed;
    if (outcome.error) throw outcome.error;
  })().catch((error) => {
    if (!controller.signal.aborted) {
      console.error(error instanceof SetupError ? error.message : 'Allocation startup failed.');
      process.exitCode = 1;
    }
  }).finally(() => {
    process.removeListener('SIGINT', cancel);
    process.removeListener('SIGTERM', cancel);
  });
}

module.exports = { repositoryRoot, parseArgs, assertNodeVersion, dependencyProblems, createLaunchPlans, catalogueIdentity, assertPortFree, startAllocation };

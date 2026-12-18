const ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$/;

async function readJson(url, timeoutMs) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs), redirect: 'error' });
    const reader = response.body?.getReader();
    if (!reader) return { status: response.status, invalid: true };
    const chunks = [];
    let bytes = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        bytes += value.byteLength;
        if (bytes > 2 * 1024 * 1024) return { status: response.status, invalid: true };
        chunks.push(value);
      }
    } finally { await reader.cancel().catch(() => {}); }
    if (!/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type') || '')) {
      return { status: response.status, invalid: true };
    }
    try { return { status: response.status, body: JSON.parse(Buffer.concat(chunks).toString('utf8')) }; }
    catch { return { status: response.status, invalid: true }; }
  } catch { return { unreachable: true }; }
}

function catalog(value) {
  return value && ['fixture', 'live'].includes(value.mode) && Array.isArray(value.scenarios)
    && value.scenarios.length <= 100 && value.scenarios.every(item => item && typeof item.scenarioId === 'string' && ID.test(item.scenarioId))
    && new Set(value.scenarios.map(item => item.scenarioId)).size === value.scenarios.length;
}

function failure(reply) {
  if (reply.unreachable) return 'No response within the time limit.';
  if (reply.invalid) return `HTTP ${reply.status}, but the response is not usable JSON API data.`;
  const code = typeof reply.body?.code === 'string' && ID.test(reply.body.code) ? ` (${reply.body.code})` : '';
  return `HTTP ${reply.status}${code}.`;
}

async function checkAllocation({ port = 3000, allocationPort = 4001, timeoutMs = 5000 } = {}) {
  if (![port, allocationPort].every(value => Number.isInteger(value) && value >= 1 && value <= 65535)
      || !Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 15000) {
    throw Error('Use valid website/Allocation ports and a timeout from 1 to 15000 ms.');
  }
  const web = `http://127.0.0.1:${port}`;
  const api = `http://127.0.0.1:${allocationPort}`;
  const [health, direct, proxied, reference, analytics] = await Promise.all([
    readJson(`${api}/health`, timeoutMs),
    readJson(`${api}/allocation/scenarios`, timeoutMs),
    readJson(`${web}/allocation/api/scenarios`, timeoutMs),
    readJson(`${web}/allocation/api/reference-sessions`, timeoutMs),
    readJson(`${web}/allocation/api/analytics`, timeoutMs),
  ]);
  const results = [];
  const add = (name, state, detail) => results.push({ name, state, detail });
  add('Allocation process', health.status === 200 && health.body?.status === 'ok' && health.body?.service === 'allocation-service' ? 'PASS' : 'FAIL',
    health.status === 200 && health.body?.service === 'allocation-service'
      ? `Allocation is responding on ${api}.`
      : `${failure(health)} Start the Allocation backend; a healthy process must identify itself as allocation-service.`);
  const directReady = direct.status === 200 && catalog(direct.body);
  add('Direct scenario API', directReady ? 'PASS' : 'FAIL', directReady
    ? `${direct.body.scenarios.length} scenarios, source ${direct.body.mode}.`
    : `${failure(direct)} If health works but this route does not, update and restart the matching Allocation backend.`);
  const webReady = proxied.status === 200 && catalog(proxied.body);
  const sameCatalog = directReady && webReady && direct.body.mode === proxied.body.mode
    && JSON.stringify(direct.body.scenarios.map(item => item.scenarioId).sort()) === JSON.stringify(proxied.body.scenarios.map(item => item.scenarioId).sort());
  add('Website to Allocation', webReady && sameCatalog ? 'PASS' : 'FAIL', !webReady
    ? `${failure(proxied)} Restart the frontend/gateway and check its Allocation address.`
    : !sameCatalog ? 'The website and direct backend do not report the same scenario source. Check the gateway address and retry.'
      : `The website on ${web} reaches the same scenario catalogue.`);
  if (reference.status === 200 && reference.body?.source === 'platform-reference'
      && reference.body?.purpose === 'reference-only' && Array.isArray(reference.body.sessions)) {
    add('Imported timetable (optional)', 'PASS', `${reference.body.sessions.length} imported reference sessions received. This does not enable live room allocation.`);
  } else if ([502, 503, 504].includes(reference.status) && typeof reference.body?.code === 'string'
      && /^PLATFORM_REFERENCE_[A-Z_]+$/.test(reference.body.code)) {
    add('Imported timetable (optional)', 'OPTIONAL', 'Reference data is not available. Start/check Platform on 8081 and its database if these records are needed. Demonstration searches can still work.');
  } else {
    add('Imported timetable route', 'FAIL', `${failure(reference)} Update the repository and restart both frontend/gateway and Allocation; an old gateway may lack this route.`);
  }
  if (analytics.status === 200 && analytics.body?.source === 'allocation-run-history' && analytics.body?.historical === true) {
    add('Saved history (optional)', 'PASS', 'Stored-run analytics are responding.');
  } else if (analytics.status === 503 && analytics.body?.code === 'RUN_STORAGE_UNAVAILABLE') {
    add('Saved history (optional)', 'OPTIONAL', 'Run storage is off or unavailable. MongoDB is needed for saved runs and analytics, but not demonstration searches.');
  } else {
    add('Saved history (optional)', 'OPTIONAL', `${failure(analytics)} Check run storage if saved results are needed.`);
  }
  return { ok: results.every(item => item.state !== 'FAIL'), url: `${web}/allocation`, results };
}

async function main() {
  const { parseArgs, assertNodeVersion } = require('./start-allocation.cjs');
  assertNodeVersion();
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log('Usage: npm run check:allocation -- [--port 3000] [--allocation-port 4001]');
    return;
  }
  const report = await checkAllocation({ port: options.port, allocationPort: options.allocationPort });
  for (const item of report.results) console.log(`${item.state}: ${item.name}\n  ${item.detail}`);
  console.log(report.ok ? `Demonstration connection is ready: ${report.url}` : 'Connection checks failed. Stop old UniSchedule terminals, update the code and run npm run dev:allocation -- --demo.');
  process.exitCode = report.ok ? 0 : 1;
}

if (require.main === module) main().catch(() => {
  console.error('The connection check could not run. Use --help and check the startup command and ports.');
  process.exitCode = 1;
});
module.exports = { checkAllocation };

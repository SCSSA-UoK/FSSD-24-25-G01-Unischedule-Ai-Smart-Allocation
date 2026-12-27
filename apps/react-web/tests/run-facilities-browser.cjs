const { spawn } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');

const root = path.resolve(__dirname, '..');

async function freePort() {
  const server = net.createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  await new Promise(resolve => server.close(resolve));
  return port;
}

async function main() {
  if (!fs.existsSync(path.join(root, 'dist/index.html'))) throw Error('Run npm run build before the Facilities browser tests.');
  const port = await freePort();
  const baseURL = `http://127.0.0.1:${port}`;
  const env = { ...process.env, FACILITIES_EDIT_ENABLED: '0', FACILITIES_API_URL: 'http://127.0.0.1:45999', FACILITIES_BROWSER_TEST_URL: baseURL };
  const website = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts', '--host', '127.0.0.1', '--port', String(port)], { cwd: root, env, windowsHide: true, stdio: 'ignore' });
  let tests;
  try {
    const deadline = Date.now() + 30000;
    let ready = false;
    while (website.exitCode === null && Date.now() < deadline) {
      try { if ((await fetch(`${baseURL}/facilities`, { signal: AbortSignal.timeout(1000) })).ok) { ready = true; break; } } catch {}
      await new Promise(resolve => setTimeout(resolve, 250));
    }
    if (!ready) throw Error('Facilities test frontend did not start.');
    // Own the process directly so Windows does not hang waiting for Playwright webServer teardown.
    tests = spawn(process.execPath, ['node_modules/playwright/cli.js', 'test', '--config', 'playwright.facilities.config.ts', 'migration.spec.ts', '--grep', 'Facilities'], { cwd: root, env, windowsHide: true, stdio: 'inherit' });
    process.exitCode = (await new Promise((resolve, reject) => { tests.once('exit', resolve); tests.once('error', reject); })) ?? 1;
  } finally {
    if (website.exitCode === null && website.signalCode === null) {
      const exited = new Promise(resolve => website.once('exit', resolve));
      website.kill();
      await exited;
    }
  }
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });

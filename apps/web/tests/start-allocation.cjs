const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const repositoryRoot = path.resolve(__dirname, '../../..');
const { startServer } = require(path.join(repositoryRoot, 'services/allocation-service/src/server.js'));
const envFile = path.join(__dirname, `.allocation-browser-${randomUUID()}.env`);
const artifactDirectory = path.resolve(__dirname, '../test-results');
const requestLog = path.join(artifactDirectory, 'backend-searches.log');
assert.equal(fs.existsSync(envFile), false, 'The isolated browser-test environment file must not exist.');

startServer({
  env: {
    ALLOCATION_PORT: '4301',
    ALLOCATION_DATA_SOURCE: 'fixture',
    ALLOCATION_PERSISTENCE: 'disabled',
    PROJECT_TIMEZONE: 'Asia/Colombo',
  },
  envFile,
}).then((server) => {
  server.on('request', (incoming) => {
    if (incoming.method === 'POST' && incoming.url?.startsWith('/allocation/')) {
      fs.mkdirSync(artifactDirectory, { recursive: true });
      fs.appendFileSync(requestLog, `${incoming.url}\n`);
    }
  });
}).catch(() => {
  console.error('Unable to start the isolated allocation browser-test backend.');
  process.exitCode = 1;
});

const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

const repositoryRoot = path.resolve(__dirname, '../../..');
const { startServer } = require(path.join(repositoryRoot, 'services/allocation-service/src/server.js'));
const envFile = path.join(__dirname, `.allocation-browser-${randomUUID()}.env`);
const artifactDirectory = path.resolve(__dirname, '../test-results');
const requestLog = path.join(artifactDirectory, 'backend-searches.log');
assert.equal(fs.existsSync(envFile), false, 'The isolated browser-test environment file must not exist.');

// An owned HTTP peer keeps browser tests independent of local/Atlas Platform data.
// The imported-record UI cases intercept their own illustrative rows in the browser.
const referencePeer = http.createServer((request, response) => {
  response.setHeader('Content-Type', 'application/json');
  if (request.method === 'GET' && request.url === '/api/reference-sessions') {
    response.end(JSON.stringify([]));
  } else if (request.method === 'GET' && request.url === '/api/reference-data/status') {
    response.end(JSON.stringify({ lecturers: 0, referenceSessions: 0, courseAssociations: 0, officialTimetable: false }));
  } else {
    response.statusCode = 404;
    response.end(JSON.stringify({ message: 'Test reference resource not found.' }));
  }
});

referencePeer.listen(0, '127.0.0.1', () => startServer({
  env: {
    ALLOCATION_PORT: '4301',
    ALLOCATION_DATA_SOURCE: 'fixture',
    ALLOCATION_PERSISTENCE: 'disabled',
    PROJECT_TIMEZONE: 'Asia/Colombo',
    ALLOCATION_REFERENCE_PLATFORM_URL: `http://127.0.0.1:${referencePeer.address().port}`,
  },
  envFile,
}).then((server) => {
  server.on('close', () => referencePeer.close());
  server.on('request', (incoming) => {
    if (incoming.method === 'POST' && incoming.url?.startsWith('/allocation/')) {
      fs.mkdirSync(artifactDirectory, { recursive: true });
      fs.appendFileSync(requestLog, `${incoming.url}\n`);
    }
  });
}).catch(() => {
  referencePeer.close();
  console.error('Unable to start the isolated allocation browser-test backend.');
  process.exitCode = 1;
}));

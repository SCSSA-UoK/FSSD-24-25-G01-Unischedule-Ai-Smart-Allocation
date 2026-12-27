const { createServer } = require('node:http');

// Immutable synthetic reference answers for the local CRUD demo. Unknown rooms fail closed.
function createReferenceFixture() {
  const checkedIdentities = new Map();
  return createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    res.setHeader('Content-Type', 'application/json');
    if (req.method !== 'GET' || url.pathname !== '/reference-check') { res.statusCode = 404; res.end('{}'); return; }
    const identity = Object.fromEntries(url.searchParams);
    const synthetic = /^facility:[0-9a-f-]{36}$/.test(identity.facilityId ?? '') && identity.directoryId === identity.facilityId.replace('facility:', 'room:');
    const previousCode = checkedIdentities.get(identity.facilityId);
    if (synthetic && previousCode === undefined) checkedIdentities.set(identity.facilityId, identity.roomCode);
    const sameIdentity = synthetic && (previousCode === undefined || previousCode === identity.roomCode);
    const state = sameIdentity && identity.roomCode === 'TEST FREE' ? 'unreferenced'
      : sameIdentity && identity.roomCode === 'TEST REFERENCED' ? 'referenced' : 'unknown';
    res.end(JSON.stringify({ ...identity, fixture: true, complete: state !== 'unknown', state }));
  });
}

if (require.main === module) {
  const port = Number(process.argv[2] ?? 4405);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('Invalid fixture port.');
  createReferenceFixture().listen(port, '127.0.0.1', () => console.log(`Synthetic reference fixture on 127.0.0.1:${port}`));
}
module.exports = { createReferenceFixture };

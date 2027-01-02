const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../../../facilities-service/src/app');
const { FacilitiesSnapshotClient } = require('../clients/live-input-clients');
const { generateDirectCandidates } = require('../services/generate-direct-candidates');
const { parseId } = require('../validation/allocation-input');

const serviceToken = 'isolated-consumer-test-token';
const startAt = '2026-11-16T09:00:00+05:30';
const endAt = '2026-11-16T11:00:00+05:30';

test('real Facilities HTTP endpoints feed the Allocation parser and candidate generator', async t => {
  let publication = {
    restrictionCoverage: 'complete',
    rooms: [
      { code: 'Lab A-1', platformRoomId: 'Lab-A1', capacity: 40, workingComputers: 32, equipment: ['computers'], building: 'IT' },
      { code: 'Lab B 2', platformRoomId: 'Lab_B2', capacity: 40, workingComputers: 40, equipment: ['computers'], building: 'IT' },
      { code: 'Lab C 3', platformRoomId: 'Lab_C3', capacity: null, workingComputers: 40, equipment: ['computers'], building: 'IT' },
      { code: 'Lab D 4', platformRoomId: 'Lab_D4', capacity: 40, workingComputers: 40, equipment: ['computers'], building: 'IT' },
    ],
    restrictions: [{ restrictionId: 'closure-1', roomId: 'Lab_B2', kind: 'closure', startAt: '2026-11-16T03:30:00Z',
      endAt: '2026-11-16T05:30:00Z', unavailableFacilities: [], usableComputers: null, reason: 'Synthetic maintenance' }],
  };
  const db = { collection: () => ({ findOne: async () => structuredClone(publication) }) };
  const server = createApp({ db, serviceToken }).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const facilitiesClient = new FacilitiesSnapshotClient({ baseUrl, serviceToken });
  for (const value of ['Lab A-1', 'Lab%20A-1']) assert.throws(() => parseId(value));
  assert.equal(parseId('Lab-A1'), 'Lab-A1');
  const snapshot = await facilitiesClient.getRoomSnapshot();
  assert.equal(snapshot.mode, 'live');
  assert.deepEqual(snapshot.restrictions, publication.restrictions);
  assert.equal(snapshot.rooms.find(room => room.roomId === 'Lab-A1').usableComputers, 32);
  assert.equal((await facilitiesClient.getRoomSnapshot()).facilitiesVersion, snapshot.facilitiesVersion);
  const platformClient = { getScenarioSnapshot: async () => ({
    mode: 'live', scenarioId: 'test-scenario', scenarioRevision: 1, timezone: 'Asia/Colombo',
    constraints: { allowTimeChanges: false, lecturerUnavailability: [], studentGroupUnavailability: [] },
    sessions: [{ sessionId: 'S1', lecturerId: 'L1', studentGroupId: 'G1', roomId: null,
      registeredStudents: 35, requiredFacilities: ['computers'], requiredWorkingComputers: 35, startAt, endAt }],
  }) };
  const result = await generateDirectCandidates({ scenarioId: 'test-scenario', scenarioRevision: 1,
    affectedSessionId: 'S1', allowedMoveCount: 0 }, { platformClient, facilitiesClient });
  assert.deepEqual(result.candidates.map(candidate => candidate.moves[0].toRoomId), ['Lab_D4']);
  const badClient = new FacilitiesSnapshotClient({ baseUrl, serviceToken: 'incorrect' });
  await assert.rejects(badClient.getRoomSnapshot(), { status: 503, code: 'DEPENDENCY_AUTH_FAILED' });
  const staleClient = new FacilitiesSnapshotClient({ baseUrl, serviceToken, async fetchImpl(url, options) {
    // Delay the restriction read until the first real HTTP response has been received and data changes.
    if (url.pathname.endsWith('/rooms')) {
      const response = await fetch(url, options);
      publication.rooms[0].capacity = 39;
      release();
      return response;
    }
    await changed;
    return fetch(url, options);
  } });
  let release;
  const changed = new Promise(resolve => { release = resolve; });
  await assert.rejects(staleClient.getRoomSnapshot(), { status: 409, code: 'STALE_FACILITIES' });
  const fresh = await facilitiesClient.getRoomSnapshot();
  assert.notEqual(fresh.facilitiesVersion, snapshot.facilitiesVersion);
  publication.restrictions[0].reason = 'New verified reason';
  assert.notEqual((await facilitiesClient.getRoomSnapshot()).facilitiesVersion, fresh.facilitiesVersion);
  publication.restrictionCoverage = 'unknown';
  await assert.rejects(facilitiesClient.getRoomSnapshot(), { status: 503, code: 'DEPENDENCY_UNAVAILABLE' });
  publication = null;
  await assert.rejects(facilitiesClient.getRoomSnapshot(), { status: 503, code: 'DEPENDENCY_UNAVAILABLE' });
});

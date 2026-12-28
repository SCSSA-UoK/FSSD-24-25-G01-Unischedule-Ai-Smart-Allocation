const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../app');

const token = 'synthetic-test-token';
function publication() {
  return {
    restrictionCoverage: 'complete',
    rooms: [
      { code: 'Lab A-1', platformRoomId: 'LAB_A1', capacity: 40, equipment: ['computers'], workingComputers: 32, building: 'Lab' },
      { code: 'Lab B 2', platformRoomId: 'Lab-B2', capacity: null, equipment: [], workingComputers: 0, building: 'Lab' },
      { code: 'Lab C 3', platformRoomId: 'Lab C 3', capacity: 40, equipment: [], workingComputers: 0, building: 'Lab' },
    ],
    restrictions: [{ restrictionId: 'closure-1', roomId: 'LAB_A1', kind: 'closure', startAt: '2026-11-16T03:30:00Z',
      endAt: '2026-11-16T05:30:00Z', unavailableFacilities: [], usableComputers: null, reason: 'Synthetic maintenance' }],
  };
}

async function start(t, source, serviceToken = token) {
  let reads = 0;
  const db = { collection(name) {
    assert.equal(name, 'allocation_publications');
    return { async findOne(query) {
      reads++;
      assert.deepEqual(query, { _id: 'current' });
      return source();
    } };
  } };
  const server = createApp({ db, serviceToken }).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const origin = `http://127.0.0.1:${server.address().port}`;
  return { get: (resource, credential = token) => fetch(`${origin}/facilities/${resource}`, {
    headers: credential === null ? {} : { Authorization: `Bearer ${credential}` },
  }), reads: () => reads };
}

test('authenticated reads map explicit identities, exclude missing facts and hash both resources', async t => {
  const data = publication();
  const { get, reads } = await start(t, () => structuredClone(data));
  for (const resource of ['rooms', 'restrictions']) {
    assert.equal((await get(resource, null)).status, 401);
    assert.equal((await get(resource, 'bad-token')).status, 401);
  }
  assert.equal(reads(), 0);
  const reply = await get('rooms');
  assert.equal(reply.headers.get('x-facilities-missing-facts'), '1');
  assert.equal(reply.headers.get('x-facilities-unresolved-mappings'), '1');
  const rooms = await reply.json();
  assert.deepEqual(rooms.rooms, [{ roomId: 'LAB_A1', seats: 40, features: ['computers'], usableComputers: 32, building: 'Lab' }]);
  const restrictions = await (await get('restrictions')).json();
  assert.deepEqual(restrictions.restrictions, data.restrictions);
  assert.equal(rooms.facilitiesVersion, restrictions.facilitiesVersion);
  data.rooms.reverse();
  assert.equal((await (await get('rooms')).json()).facilitiesVersion, rooms.facilitiesVersion);
  data.rooms.find(room => room.platformRoomId === 'LAB_A1').capacity = 39;
  const changed = await (await get('rooms')).json();
  assert.notEqual(changed.facilitiesVersion, rooms.facilitiesVersion);
  data.restrictions[0].reason = 'Updated maintenance';
  assert.notEqual((await (await get('restrictions')).json()).facilitiesVersion, changed.facilitiesVersion);
});

test('unknown coverage, ambiguous IDs, invalid restrictions and source failure fail closed', async t => {
  let data = publication();
  const { get } = await start(t, () => { if (data === undefined) throw Error('private driver text'); return structuredClone(data); });
  for (const change of [
    p => { p.restrictionCoverage = 'unknown'; },
    p => { p.rooms.push({ ...p.rooms[0], code: 'lABa1' }); },
    p => { p.rooms[1].platformRoomId = p.rooms[0].platformRoomId; },
    p => { p.restrictions[0].endAt = '2026-02-30T00:00:00Z'; },
    p => { p.restrictions[0].roomId = 'missing'; },
    p => { p.rooms[0].workingComputers = null; },
  ]) {
    data = publication(); change(data);
    for (const resource of ['rooms', 'restrictions']) assert.equal((await get(resource)).status, 503);
  }
  for (const value of [null, undefined]) {
    data = value;
    const response = await get('restrictions');
    assert.equal(response.status, 503);
    assert.doesNotMatch(await response.text(), /private driver text/);
  }
  data = publication(); data.restrictions = [];
  assert.deepEqual((await (await get('restrictions')).json()).restrictions, []);
});

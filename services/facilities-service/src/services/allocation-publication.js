const { createHash, timingSafeEqual } = require('node:crypto');
const { normalizeRoomCode } = require('../../../../shared/room-code.mjs');

const id = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$/.test(value);
const label = value => typeof value === 'string' && value.length <= 200 && /\S/.test(value);
const count = value => Number.isInteger(value) && value >= 0 && value <= 100000;
const features = value => Array.isArray(value) && value.length <= 100 && value.every(id)
  && new Set(value).size === value.length;
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;

function timestamp(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(value)) return false;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString() === value.replace('Z', '.000Z');
}

class PublicationError extends Error {}

function unavailable(reason = 'Verified facilities publication is unavailable.') {
  throw new PublicationError(reason);
}

async function readAllocationSnapshot(db) {
  // One atomic MongoDB document contains the verified facts, mappings and coverage assertion.
  const publication = await db.collection('allocation_publications').findOne({ _id: 'current' });
  if (publication?.restrictionCoverage !== 'complete') unavailable('Verified restriction coverage is unavailable.');
  if (!Array.isArray(publication.rooms) || !Array.isArray(publication.restrictions)
      || publication.restrictions.length > 5000) unavailable();

  const codes = new Set();
  const knownIds = new Set();
  const rooms = [];
  let missingFacts = 0;
  let unresolvedMappings = 0;
  for (const room of publication.rooms) {
    if (!room || !label(room.code) || !normalizeRoomCode(room.code)) unavailable();
    const code = normalizeRoomCode(room.code);
    // A collision makes the publisher's identity mapping ambiguous even if one room has missing facts.
    if (codes.has(code)) unavailable('Ambiguous normalized room code in verified publication.');
    codes.add(code);
    if (!id(room.platformRoomId)) {
      unresolvedMappings++;
      continue;
    }
    if (knownIds.has(room.platformRoomId)) unavailable('Ambiguous Platform room ID in verified publication.');
    knownIds.add(room.platformRoomId);
    if (!count(room.capacity) || room.capacity === 0 || !count(room.workingComputers)
        || !features(room.equipment) || !label(room.building)) {
      missingFacts++;
      continue;
    }
    rooms.push({ roomId: room.platformRoomId, seats: room.capacity, features: [...room.equipment].sort(compare),
      usableComputers: room.workingComputers, building: room.building });
  }
  if (!rooms.length) unavailable('No room has complete verified facts and a resolved Platform ID.');
  if (rooms.length > 1000) unavailable();
  rooms.sort((a, b) => compare(a.roomId, b.roomId));
  const eligibleIds = new Set(rooms.map(room => room.roomId));
  const restrictionIds = new Set();
  const restrictions = [];
  for (const item of publication.restrictions) {
    if (!item || !id(item.restrictionId) || restrictionIds.has(item.restrictionId)
        || !knownIds.has(item.roomId) || !['closure', 'equipment-outage'].includes(item.kind)
        || !timestamp(item.startAt) || !timestamp(item.endAt) || item.startAt >= item.endAt
        || !features(item.unavailableFacilities) || !(item.usableComputers === null || count(item.usableComputers))
        || !label(item.reason) || (item.kind === 'equipment-outage' && item.usableComputers === null
          && item.unavailableFacilities.length === 0)) unavailable();
    restrictionIds.add(item.restrictionId);
    if (!eligibleIds.has(item.roomId)) continue;
    restrictions.push({ restrictionId: item.restrictionId, roomId: item.roomId, kind: item.kind,
      startAt: item.startAt, endAt: item.endAt, unavailableFacilities: [...item.unavailableFacilities].sort(compare),
      usableComputers: item.usableComputers, reason: item.reason });
  }
  restrictions.sort((a, b) => compare(a.restrictionId, b.restrictionId));
  const facilitiesVersion = createHash('sha256').update(JSON.stringify({ rooms, restrictions })).digest('hex');
  return { facilitiesVersion, rooms, restrictions, missingFacts, unresolvedMappings };
}

function registerAllocationRoutes(app, { db, serviceToken }) {
  function authorize(req, res, next) {
    res.set('Cache-Control', 'no-store');
    if (!serviceToken) return res.status(503).json({ message: 'Facilities service authentication is unavailable.' });
    const supplied = Buffer.from(req.get('authorization') ?? '');
    const expected = Buffer.from(`Bearer ${serviceToken}`);
    if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
      return res.status(401).json({ message: 'Service credentials were not accepted.' });
    }
    next();
  }
  for (const resource of ['rooms', 'restrictions']) {
    app.get(`/facilities/${resource}`, authorize, async (_req, res) => {
      try {
        const snapshot = await readAllocationSnapshot(db);
        res.set('X-Facilities-Missing-Facts', String(snapshot.missingFacts));
        res.set('X-Facilities-Unresolved-Mappings', String(snapshot.unresolvedMappings));
        res.json({ mode: 'live', facilitiesVersion: snapshot.facilitiesVersion, [resource]: snapshot[resource] });
      } catch (error) {
        const message = error instanceof PublicationError ? error.message : 'Verified facilities publication is unavailable.';
        res.status(503).json({ message });
      }
    });
  }
}

module.exports = { registerAllocationRoutes };

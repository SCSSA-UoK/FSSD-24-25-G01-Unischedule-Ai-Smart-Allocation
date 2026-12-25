const rooms = require('../../../../data/facilities/faculty-science-rooms.json');
const { normalizeRoomCode } = require('../../../../shared/room-code.mjs');

const DEMO_CODES = ['SCI-101', 'SCI-204', 'SCI-310', 'TEC-105', 'TEC-207', 'TEC-302', 'ART-102', 'ART-215', 'MGT-301'];

async function seedFacultyDirectory(db) {
  const collection = db.collection('facilities');
  let inserted = 0;
  for (const room of rooms) {
    const identity = `faculty-science:${room.code}`;
    const normalizedRoomCode = normalizeRoomCode(room.code);
    // Match either the stable identity or the existing room code. A later code edit
    // retains the seeded identity and must not cause the original room to be reinserted.
    const result = await collection.updateOne({ $or: [
      { _id: identity }, { id: room.code }, { code: room.code }, { normalizedRoomCode },
    ] }, {
      $setOnInsert: {
        ...room,
        _id: identity,
        id: room.code,
        normalizedRoomCode,
        capacity: null,
        status: 'Unknown',
        equipment: [],
      },
    }, { upsert: true });
    inserted += result.upsertedCount;
  }
  const codes = rooms.map(room => room.code);
  const count = await collection.countDocuments({ $or: [
    { _id: { $in: codes.map(code => `faculty-science:${code}`) } },
    { id: { $in: codes } }, { code: { $in: codes } },
    { normalizedRoomCode: { $in: codes.map(normalizeRoomCode) } },
  ] });
  const demoCount = await collection.countDocuments({ code: { $in: DEMO_CODES } });
  // No backend room/booking contract exists yet. Never delete an existing document
  // or repoint references merely because its code matches a former frontend demo.
  return { inserted, count, preservedDemoRecords: demoCount };
}

module.exports = { seedFacultyDirectory, DEMO_CODES };

const rooms = require('../../../../data/facilities/faculty-science-rooms.json');

const DEMO_CODES = ['SCI-101', 'SCI-204', 'SCI-310', 'TEC-105', 'TEC-207', 'TEC-302', 'ART-102', 'ART-215', 'MGT-301'];

async function seedFacultyDirectory(db) {
  const collection = db.collection('facilities');
  let inserted = 0;
  for (const room of rooms) {
    // Full official code is the identity. Never reset later admin edits or statuses.
    // Deterministic _id also prevents two concurrent seeds creating duplicate rooms.
    const result = await collection.updateOne({ code: room.code }, {
      $setOnInsert: {
        ...room,
        _id: `faculty-science:${room.code}`,
        id: room.code,
        capacity: null,
        status: 'Unknown',
        equipment: [],
      },
    }, { upsert: true });
    inserted += result.upsertedCount;
  }
  const count = await collection.countDocuments({ code: { $in: rooms.map((room) => room.code) } });
  const demoCount = await collection.countDocuments({ code: { $in: DEMO_CODES } });
  // No backend room/booking contract exists yet. Never delete an existing document
  // or repoint references merely because its code matches a former frontend demo.
  return { inserted, count, preservedDemoRecords: demoCount };
}

module.exports = { seedFacultyDirectory, DEMO_CODES };

const express = require('express');
const mongoose = require('mongoose');

function createApp({ db = mongoose.connection.db } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.get('/api/facilities', async (_req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
      const rooms = await db.collection('facilities').find({}).sort({ code: 1, _id: 1 }).toArray();
      res.json(rooms.map((room) => ({
        _id: String(room._id),
        id: room.id,
        code: room.code,
        name: room.name,
        building: room.building,
        floor: room.floor ?? '',
        type: room.type ?? null,
        capacity: room.capacity ?? null,
        status: room.status ?? 'Unknown',
        equipment: room.equipment ?? [],
        notes: room.notes ?? '',
      })));
    } catch {
      res.status(503).json({ message: 'The facilities directory is unavailable. Please try again.' });
    }
  });
  app.all('/api/facilities', (_req, res) => {
    res.set('Allow', 'GET').status(405).json({ message: 'Only room listing is available.' });
  });
  return app;
}

module.exports = { createApp };

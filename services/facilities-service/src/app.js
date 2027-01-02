const express = require('express');
const mongoose = require('mongoose');
const { randomUUID } = require('node:crypto');
const { registerAllocationRoutes } = require('./services/allocation-publication');
const { checkReferences } = require('./services/reference-check');
const { normalizeRoomCode } = require('../../../shared/room-code.mjs');

const types = ['Lecture Room', 'Computer Lab', 'Laboratory', 'Hall', 'Lecture Theatre', 'Meeting Room'];
const statuses = ['Unknown', 'Available', 'In Use', 'Maintenance'];

function formatRoom(room) {
  return {
    _id: String(room._id), id: room.id, code: room.code, name: room.name,
    building: room.building, floor: room.floor ?? '', type: room.type ?? null,
    capacity: room.capacity ?? null, status: room.status ?? 'Unknown',
    equipment: room.equipment ?? [], notes: room.notes ?? '',
  };
}

function validateUpdate(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body) || !Object.keys(body).length) return 'Supply room fields to update.';
  for (const [field, value] of Object.entries(body)) {
    switch (field) {
      case 'code':
      case 'name':
      case 'building':
        if (typeof value !== 'string' || !value.trim() || (field === 'code' && !normalizeRoomCode(value))) return `Enter a valid ${field}.`;
        break;
      case 'floor':
      case 'notes':
        if (typeof value !== 'string') return `Enter a valid ${field}.`;
        break;
      case 'type':
        if (value !== null && !types.includes(value)) return 'Select a valid facility type.';
        break;
      case 'status':
        if (!statuses.includes(value)) return 'Select a valid status.';
        break;
      case 'capacity':
        if (value !== null && (!Number.isSafeInteger(value) || value <= 0)) return 'Capacity must be a positive whole number or null.';
        break;
      case 'equipment':
        if (!Array.isArray(value) || value.some(item => typeof item !== 'string' || !item.trim())) return 'Equipment must be a list of non-empty strings.';
        break;
      default: return 'Only editable room fields may be supplied.';
    }
  }
  return null;
}

function editableFields(body) {
  const update = { ...body };
  for (const field of ['code', 'name', 'building']) if (field in update) update[field] = update[field].trim();
  return update;
}

async function hasDuplicateCode(collection, code, id) {
  const query = id ? { _id: { $ne: id } } : {};
  const others = await collection.find(query, { projection: { code: 1 } }).toArray();
  return others.some(room => typeof room.code === 'string' && normalizeRoomCode(room.code) === normalizeRoomCode(code));
}

function createApp({ db = mongoose.connection.db, editEnabled = false, referenceFixtureUrl, serviceToken } = {}) {
  const app = express();
  app.disable('x-powered-by');
  registerAllocationRoutes(app, { db, serviceToken });
  const localEdit = editEnabled && /^facilities_test_[A-Za-z0-9_-]+$/.test(db?.databaseName ?? '');
  const canEdit = (req) => localEdit && ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress);
  function capabilities(req, res) {
    res.set('Cache-Control', 'no-store');
    res.set('X-Facilities-Edit-Enabled', canEdit(req) ? 'true' : 'false');
    res.set('X-Facilities-Reference-Mode', canEdit(req) && referenceFixtureUrl ? 'fixture' : 'unavailable');
  }
  app.get('/api/facilities', async (req, res) => {
    capabilities(req, res);
    try {
      const rooms = await db.collection('facilities').find({}).sort({ code: 1, _id: 1 }).toArray();
      res.json(rooms.map(formatRoom));
    } catch {
      res.status(503).json({ message: 'The facilities directory is unavailable. Please try again.' });
    }
  });
  app.get('/api/facilities/:id', async (req, res) => {
    capabilities(req, res);
    try {
      const room = await db.collection('facilities').findOne({ _id: req.params.id });
      if (!room) return res.status(404).json({ message: 'Room not found.' });
      res.json(formatRoom(room));
    } catch { res.status(503).json({ message: 'Room details are unavailable. Please try again.' }); }
  });

  function authorize(req, res, next) {
    res.set('Cache-Control', 'no-store');
    if (!canEdit(req)) return res.status(403).json({ message: 'Room writes are disabled.' });
    if (req.method !== 'DELETE' && !req.is('application/json')) return res.status(415).json({ message: 'Send application/json.' });
    next();
  }
  // Serialize the local service's checks and mutations; the isolated unique index also protects against competing instances.
  let pendingMutation = Promise.resolve();
  function mutate(operation) {
    return async (req, res) => {
      const run = pendingMutation.then(() => operation(db.collection('facilities'), req, res));
      pendingMutation = run.catch(() => {});
      try { await run; }
      catch (error) {
        if (error?.code === 11000) return res.status(409).json({ message: 'This room code is already registered.' });
        res.status(503).json({ message: 'The room operation could not be completed. Please try again.' });
      }
    };
  }
  const json = express.json({ limit: '32kb' });
  app.post('/api/facilities', authorize, json, mutate(async (collection, req, res) => {
    const error = validateUpdate(req.body);
    if (error) return res.status(400).json({ message: error });
    const fields = editableFields(req.body);
    if (!fields.code || !fields.name || !fields.building) return res.status(400).json({ message: 'Enter a room code, name and building.' });
    if (await hasDuplicateCode(collection, fields.code)) return res.status(409).json({ message: 'This room code is already registered.' });
    const uuid = randomUUID();
    const room = { floor: '', type: null, capacity: null, status: 'Unknown', equipment: [], notes: '', ...fields,
      _id: `facility:${uuid}`, id: `room:${uuid}`, normalizedRoomCode: normalizeRoomCode(fields.code) };
    await collection.insertOne(room);
    res.status(201).json(formatRoom(room));
  }));
  app.put('/api/facilities/:id', authorize, json, mutate(async (collection, req, res) => {
    const error = validateUpdate(req.body);
    if (error) return res.status(400).json({ message: error });
    const update = editableFields(req.body);
    const identity = { _id: req.params.id };
    const existing = await collection.findOne(identity);
    if (!existing) return res.status(404).json({ message: 'Room not found.' });
    if (Object.hasOwn(update, 'code')) {
      if (await hasDuplicateCode(collection, update.code, identity._id)) return res.status(409).json({ message: 'This room code is already registered.' });
      update.normalizedRoomCode = normalizeRoomCode(update.code);
    }
    const updated = await collection.findOneAndUpdate(identity, { $set: update }, { returnDocument: 'after' });
    if (!updated) return res.status(404).json({ message: 'Room not found.' });
    res.json(formatRoom(updated));
  }));
  app.delete('/api/facilities/:id', authorize, mutate(async (collection, req, res) => {
    const room = await collection.findOne({ _id: req.params.id });
    if (!room) return res.status(404).json({ message: 'Room not found.' });
    const check = await checkReferences(room, referenceFixtureUrl);
    if (check.status !== 200) return res.status(check.status).json({ message: check.message });
    // The fixture has immutable synthetic references. Match the checked identity at deletion time.
    const result = await collection.deleteOne({ _id: room._id, id: room.id, code: room.code });
    if (!result.deletedCount) return res.status(503).json({ message: 'Room changed during the reference check. Retry the deletion.' });
    res.json({ _id: room._id, deleted: true });
  }));
  app.all('/api/facilities', (_req, res) => {
    res.set('Allow', 'GET, POST').status(405).json({ message: 'Method not supported.' });
  });
  app.all('/api/facilities/:id', (_req, res) => {
    res.set('Allow', 'GET, PUT, DELETE').status(405).json({ message: 'Method not supported.' });
  });
  app.use((error, _req, res, next) => {
    if (error instanceof SyntaxError || error.status === 413 || error instanceof URIError) {
      return res.status(error.status === 413 ? 413 : 400).json({ message: 'Invalid room request.' });
    }
    next(error);
  });
  return app;
}

module.exports = { createApp };

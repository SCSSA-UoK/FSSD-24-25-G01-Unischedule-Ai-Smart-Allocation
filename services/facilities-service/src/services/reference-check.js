const unavailable = { status: 503, message: 'Deletion blocked: Platform has no authoritative active room-reference check with a stable room identity and concurrency guarantee.' };
const fixtureUnavailable = { status: 503, message: 'Deletion blocked: the isolated reference fixture is unavailable or its answer is inconclusive.' };

async function checkReferences(room, fixtureUrl) {
  if (!fixtureUrl) return unavailable;
  // This contract intentionally exists only for an isolated, immutable synthetic fixture.
  if (!/^http:\/\/127\.0\.0\.1:\d{1,5}\/?$/.test(fixtureUrl)
      || typeof room._id !== 'string' || typeof room.id !== 'string' || typeof room.code !== 'string') return fixtureUnavailable;
  try {
    const target = new URL('/reference-check', fixtureUrl);
    target.search = new URLSearchParams({ facilityId: room._id, directoryId: room.id, roomCode: room.code }).toString();
    const response = await fetch(target, { redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(3000) });
    if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) return fixtureUnavailable;
    const answer = await response.json();
    if (answer?.fixture !== true || answer.facilityId !== room._id || answer.directoryId !== room.id || answer.roomCode !== room.code || answer.complete !== true) return fixtureUnavailable;
    if (answer.state === 'referenced') return { status: 409, message: 'Deletion blocked: this room has an active reference in the isolated fixture.' };
    if (answer.state === 'unreferenced') return { status: 200 };
    return fixtureUnavailable;
  } catch { return fixtureUnavailable; }
}

module.exports = { checkReferences };

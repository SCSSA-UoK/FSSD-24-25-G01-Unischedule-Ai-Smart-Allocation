const { evaluateRoomChecks, findRoomConflicts } = require('./room-checks');

function canonicalMoves(moves, targetId) {
  return [...moves].sort((first, second) => {
    if (first.sessionId === targetId) return 1;
    if (second.sessionId === targetId) return -1;
    return first.sessionId < second.sessionId ? -1 : first.sessionId > second.sessionId ? 1 : 0;
  }).map((move) => ({ ...move }));
}

// Apply every move together. Sequential application would reject valid swaps and rotations.
function inspectFinalAssignment(input, moves) {
  const assignments = new Map(moves.map((move) => [move.sessionId, move.toRoomId]));
  const finalSessions = input.snapshot.sessions.map((session) => assignments.has(session.sessionId)
    ? { ...session, roomId: assignments.get(session.sessionId) } : session);
  const rooms = new Map(input.snapshot.rooms.map((room) => [room.roomId, room]));
  const sessions = new Map(finalSessions.map((session) => [session.sessionId, session]));
  const checks = moves.map((move) => ({
    sessionId: move.sessionId,
    ...evaluateRoomChecks(rooms.get(move.toRoomId), sessions.get(move.sessionId), {
      sessions: finalSessions, restrictions: input.snapshot.restrictions,
    }),
  }));
  return { checks, eligible: checks.every((check) => check.eligible) };
}

// Each extra move must free a destination needed by the target or another required move.
// Reachability permits rotations; an unrelated room improvement is not part of this recovery plan.
function hasCausalDisplacements(input, moves) {
  const byId = new Map(moves.map((move) => [move.sessionId, move]));
  const originals = new Map(input.snapshot.sessions.map((session) => [session.sessionId, session]));
  const reached = new Set();
  const pending = [input.affectedSession.sessionId];
  while (pending.length > 0) {
    const id = pending.pop();
    if (reached.has(id)) continue;
    reached.add(id);
    const move = byId.get(id);
    if (!move) return false;
    for (const blockerId of findRoomConflicts(move.toRoomId, originals.get(id), input.snapshot.sessions)) {
      if (!byId.has(blockerId)) return false;
      if (!reached.has(blockerId)) pending.push(blockerId);
    }
  }
  return reached.size === moves.length;
}

function planKind(moves, targetId) {
  if (moves.length === 1) return 'direct';
  if (moves.length > 2) return 'chain';
  const target = moves.find((move) => move.sessionId === targetId);
  const other = moves.find((move) => move.sessionId !== targetId);
  return target.fromRoomId !== null && other.toRoomId === target.fromRoomId ? 'swap' : 'relocation';
}

module.exports = { canonicalMoves, inspectFinalAssignment, hasCausalDisplacements, planKind };

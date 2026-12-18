const { performance } = require('node:perf_hooks');
const { checkRoomSuitability, evaluateRoomChecks } = require('./room-checks');
const { createCandidateId } = require('./candidate-id');
const { canonicalMoves, inspectFinalAssignment, planKind } = require('./room-plan');

function searchMultiStepCandidates(input, { clock = () => performance.now(), maxStates = 500 } = {}) {
  if (!Number.isInteger(maxStates) || maxStates < 1 || maxStates > 10000) {
    throw new RangeError('maxStates must be an integer from 1 to 10000.');
  }
  const { snapshot, request, affectedSession } = input;
  const targetId = affectedSession.sessionId;
  const maxDisplaced = Math.min(request.allowedMoveCount, 2);
  const rooms = [...snapshot.rooms].sort((a, b) => a.roomId < b.roomId ? -1 : a.roomId > b.roomId ? 1 : 0);
  const sessions = new Map(snapshot.sessions.map((session) => [session.sessionId, session]));
  const queue = [];
  const visited = new Set();
  const candidates = [];
  const roomChecks = [];
  const reasons = [`Searched original-time room plans with at most ${maxDisplaced} displaced existing session(s).`];
  const startedAt = clock();
  let exploredStates = 0;
  let timedOut = false;
  let stateLimitReached = false;
  let candidateLimitReached = false;
  const expired = () => {
    if (clock() - startedAt >= request.limits.timeoutMs) timedOut = true;
    return timedOut;
  };
  const moveTo = (session, roomId) => ({
    sessionId: session.sessionId, fromRoomId: session.roomId, toRoomId: roomId,
    startAt: session.startAt, endAt: session.endAt,
  });
  function enqueue(moves) {
    const ordered = canonicalMoves(moves, targetId);
    const key = JSON.stringify(ordered.map((move) => [move.sessionId, move.toRoomId]));
    if (visited.has(key)) return;
    if (queue.length >= maxStates) {
      stateLimitReached = true;
      return;
    }
    visited.add(key);
    queue.push(ordered);
  }

  for (const room of rooms) {
    if (room.roomId === affectedSession.roomId) continue;
    if (expired()) break;
    const check = evaluateRoomChecks(room, affectedSession, {
      sessions: snapshot.sessions, restrictions: snapshot.restrictions,
    });
    roomChecks.push(check);
    if (check.suitable) enqueue([moveTo(affectedSession, room.roomId)]);
  }

  for (let index = 0; index < queue.length; index++) {
    if (expired()) break;
    const moves = queue[index];
    exploredStates++;
    const movedIds = new Set(moves.map((move) => move.sessionId));
    const final = inspectFinalAssignment(input, moves);
    if (final.eligible) {
      if (candidates.length === request.limits.maxCandidates) {
        candidateLimitReached = true;
        break;
      }
      candidates.push({
        candidateId: createCandidateId(input, moves), kind: planKind(moves, targetId),
        validationStatus: 'pending', displacedExistingSessions: moves.length - 1, moves,
        reasons: [
          `All ${moves.length} proposed move(s) pass local room checks together at their original times.`,
          'Platform validation is pending; the proposal does not change bookings.',
        ],
      });
      continue;
    }
    if (moves.length - 1 === maxDisplaced || final.checks.some((check) => !check.suitable)) continue;
    // A collision between two already-moved sessions cannot be fixed by moving either again.
    if (final.checks.some((check) => check.blockingSessionIds.some((id) => movedIds.has(id)))) continue;
    const blockerIds = [...new Set(final.checks.flatMap((check) => check.blockingSessionIds))].sort();
    const blocker = sessions.get(blockerIds[0]);
    if (!blocker) continue;
    for (const destination of rooms) {
      if (expired()) break;
      if (destination.roomId === blocker.roomId) continue;
      if (checkRoomSuitability(destination, blocker, snapshot.restrictions).suitable) {
        enqueue([...moves, moveTo(blocker, destination.roomId)]);
      }
    }
  }

  if (timedOut) reasons.push('Search time limit reached; remaining states were not checked.');
  if (stateLimitReached) reasons.push('Search state limit reached; additional assignment states were omitted.');
  if (candidateLimitReached) reasons.push('Candidate limit reached; additional feasible alternatives were omitted.');
  const truncated = timedOut || stateLimitReached || candidateLimitReached;
  if (!candidates.length && !truncated) {
    reasons.push('No feasible plan was found within the declared displacement bound under local room checks.');
  }
  return {
    candidates, roomChecks, truncated, reasons,
    searchStats: { exploredStates, generatedStates: queue.length, maxStates, maxDisplaced },
  };
}

module.exports = { searchMultiStepCandidates };

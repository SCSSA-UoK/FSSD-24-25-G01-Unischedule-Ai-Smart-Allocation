const test = require('node:test');
const assert = require('node:assert/strict');
const { loadFixture, createFixtureClients } = require('../clients/fixture-clients');
const { generateMultiStepCandidates } = require('../services/generate-multi-step-candidates');
const { generateDirectCandidates } = require('../services/generate-direct-candidates');
const { generateRoomSwaps } = require('../services/generate-room-swaps');
const { scoreCandidates } = require('../services/score-candidates');
const { createCandidateId } = require('../algorithms/candidate-id');
const { prepareAllocationInput } = require('../services/prepare-allocation-input');
const { inspectFinalAssignment } = require('../algorithms/room-plan');
const { parseValidationProposal } = require('../validation/platform-validation');

function run(fixture, options) {
  return generateMultiStepCandidates(fixture.request, createFixtureClients({ fixture }), options);
}

function scoreRequest(fixture, candidates) {
  return {
    scenarioId: fixture.scenarioId, scenarioRevision: fixture.scenarioRevision,
    facilitiesVersion: fixture.facilitiesVersion, affectedSessionId: fixture.request.affectedSessionId,
    allowedMoveCount: fixture.request.allowedMoveCount,
    candidates: candidates.map(({ candidateId, moves }) => ({ candidateId, moves: structuredClone(moves) })),
  };
}

function booking(fixture, id, roomId, students, start = '09:00', end = '11:00') {
  return {
    ...structuredClone(fixture.sessions.find((session) => session.sessionId === 'S007')),
    sessionId: id, lecturerId: `L_${id}`, studentGroupId: `G_${id}`, roomId,
    registeredStudents: students, requiredFacilities: ['projector'], requiredWorkingComputers: 0,
    startAt: `2026-11-16T${start}:00+05:30`, endAt: `2026-11-16T${end}:00+05:30`,
  };
}

function twoOriginalBlockers() {
  const fixture = loadFixture('two-displacement');
  fixture.rooms = fixture.rooms.filter((room) => room.roomId !== 'ROOM_D');
  fixture.sessions = [
    booking(fixture, 'S001', 'HALL_A', 40, '09:00', '10:00'),
    fixture.sessions.find((session) => session.sessionId === 'S002'),
    booking(fixture, 'S003', 'HALL_A', 30, '10:00', '11:00'),
    fixture.sessions.find((session) => session.sessionId === 'S007'),
  ];
  return fixture;
}

test('the chain fixture needs two displacements and produces the canonical three-move plan', async () => {
  const fixture = loadFixture('two-displacement');
  const clients = createFixtureClients({ fixture });
  assert.deepEqual((await generateDirectCandidates(fixture.request, clients)).candidates, []);
  assert.deepEqual((await generateRoomSwaps(fixture.request, clients)).candidates, []);
  const result = await run(fixture);
  assert.equal(result.scope, 'bounded-multi-step');
  assert.equal(result.validationStatus, 'pending');
  assert.equal(result.mode, 'fixture');
  assert.equal(result.truncated, false);
  assert.equal(result.candidates.length, 1);
  const candidate = result.candidates[0];
  assert.equal(candidate.kind, 'chain');
  assert.equal(candidate.displacedExistingSessions, 2);
  assert.deepEqual(candidate.moves, fixture.expected.proposal.moves);
  assert.equal(candidate.candidateId, createCandidateId({ snapshot: fixture }, candidate.moves));
  assert.deepEqual(result.searchStats, { exploredStates: 7, generatedStates: 7, maxStates: 500, maxDisplaced: 2 });
  assert.equal(candidate.cost, undefined);
  assert.equal(result.expected, undefined);
});

test('displacement bounds of zero and one complete empty within their declared scope', async () => {
  for (const allowedMoveCount of [0, 1]) {
    const fixture = loadFixture('two-displacement');
    fixture.request.allowedMoveCount = allowedMoveCount;
    const result = await run(fixture);
    assert.deepEqual(result.candidates, []);
    assert.equal(result.truncated, false);
    assert.equal(result.searchStats.maxDisplaced, allowedMoveCount);
    assert.ok(result.reasons.some((reason) => reason.includes('within the declared displacement bound')));
  }
  const fixture = loadFixture('two-displacement');
  fixture.request.allowedMoveCount = 3;
  const result = await run(fixture);
  assert.equal(result.searchStats.maxDisplaced, 2);
  assert.ok(result.candidates.every((candidate) => candidate.moves.length <= 3));
});

test('direct, relocation and swap content identities agree with the existing narrower generators', async () => {
  for (const [name, generator, kind] of [
    ['direct-room', generateDirectCandidates, 'direct'],
    ['single-relocation', generateRoomSwaps, 'relocation'],
    ['single-swap', generateRoomSwaps, 'swap'],
  ]) {
    const fixture = loadFixture(name);
    const previous = await generator(fixture.request, createFixtureClients({ fixture }));
    const result = await run(fixture);
    const matching = result.candidates.find((candidate) => candidate.candidateId === previous.candidates[0].candidateId);
    assert.ok(matching);
    assert.equal(matching.kind, kind);
    assert.deepEqual(matching.moves, previous.candidates[0].moves);
  }
});

test('two original blockers over different portions of the target interval can share a destination', async () => {
  const fixture = twoOriginalBlockers();
  const result = await run(fixture);
  assert.equal(result.candidates.length, 1);
  assert.deepEqual(result.candidates[0].moves.map((move) => [move.sessionId, move.toRoomId]), [
    ['S001', 'ROOM_C'], ['S003', 'ROOM_C'], ['S007', 'HALL_A'],
  ]);
  const input = await prepareAllocationInput(fixture.request, createFixtureClients({ fixture }));
  assert.equal(inspectFinalAssignment(input, result.candidates[0].moves).eligible, true);
  const scored = await scoreCandidates(scoreRequest(fixture, result.candidates), createFixtureClients({ fixture }));
  assert.equal(scored.rankedCandidates[0].kind, 'chain');
});

test('a three-room rotation is valid when all assignments change together', async () => {
  const fixture = loadFixture('two-displacement');
  fixture.sessions.find((session) => session.sessionId === 'S007').roomId = 'ROOM_D';
  const result = await run(fixture);
  assert.equal(result.candidates.length, 1);
  assert.deepEqual(result.candidates[0].moves.map((move) => [move.fromRoomId, move.toRoomId]), [
    ['HALL_A', 'ROOM_C'], ['ROOM_C', 'ROOM_D'], ['ROOM_D', 'HALL_A'],
  ]);
  const scored = await scoreCandidates(scoreRequest(fixture, result.candidates), createFixtureClients({ fixture }));
  assert.equal(scored.rankedCandidates[0].cost, 203.5);
});

test('capacity and a moved blocker full interval are checked beyond the target interval', async () => {
  for (const mutate of [
    (fixture) => { fixture.rooms.find((room) => room.roomId === 'ROOM_D').seats = 29; },
    (fixture) => {
      fixture.sessions.find((session) => session.sessionId === 'S003').endAt = '2026-11-16T12:00:00+05:30';
      fixture.sessions.push(booking(fixture, 'S009', 'ROOM_D', 10, '11:00', '12:00'));
    },
    (fixture) => {
      fixture.sessions.find((session) => session.sessionId === 'S003').endAt = '2026-11-16T12:00:00+05:30';
      fixture.restrictions.push({
        restrictionId: 'closed-later', roomId: 'ROOM_D', kind: 'closure',
        startAt: '2026-11-16T11:00:00+05:30', endAt: '2026-11-16T12:00:00+05:30',
        unavailableFacilities: [], usableComputers: null, reason: 'Fictional later closure.',
      });
    },
  ]) {
    const fixture = loadFixture('two-displacement');
    mutate(fixture);
    const result = await run(fixture);
    assert.deepEqual(result.candidates, []);
    assert.equal(result.truncated, false);
  }
});

test('overlapping displaced lectures cannot share one final room', async () => {
  const fixture = twoOriginalBlockers();
  fixture.sessions.find((session) => session.sessionId === 'S001').endAt = '2026-11-16T10:30:00+05:30';
  const result = await run(fixture);
  assert.deepEqual(result.candidates, []);
  assert.equal(result.truncated, false);
});

test('state and time budgets report incomplete search with bounded counters', async () => {
  const fixture = loadFixture('two-displacement');
  const stateLimited = await run(fixture, { maxStates: 1 });
  assert.equal(stateLimited.truncated, true);
  assert.equal(stateLimited.searchStats.generatedStates, 1);
  assert.equal(stateLimited.searchStats.exploredStates, 1);
  assert.ok(stateLimited.reasons.some((reason) => reason.includes('state limit')));
  let tick = 0;
  const timeLimited = await run(fixture, { clock: () => tick++ * 2000 });
  assert.equal(timeLimited.truncated, true);
  assert.equal(timeLimited.searchStats.exploredStates, 0);
  assert.ok(timeLimited.reasons.some((reason) => reason.includes('time limit')));
  for (const maxStates of [0, -1, 1.5, 10001]) {
    await assert.rejects(run(fixture, { maxStates }), RangeError);
  }
});

test('candidate cap truncates only when another feasible candidate would be omitted', async () => {
  const fixture = loadFixture('direct-room');
  fixture.request.allowedMoveCount = 0;
  fixture.request.limits.maxCandidates = 1;
  assert.equal((await run(fixture)).truncated, false);
  fixture.rooms.push({ ...structuredClone(fixture.rooms.find((room) => room.roomId === 'HALL_A')), roomId: 'HALL_B' });
  const result = await run(fixture);
  assert.equal(result.candidates.length, 1);
  assert.equal(result.truncated, true);
  assert.ok(result.reasons.some((reason) => reason.includes('Candidate limit')));
});

test('canonical search is deterministic, does not revisit assignments and leaves source objects unchanged', async () => {
  const fixture = loadFixture('two-displacement');
  const before = structuredClone(fixture);
  const first = await run(fixture);
  fixture.rooms.reverse();
  fixture.sessions.reverse();
  const reordered = structuredClone(fixture);
  const second = await run(fixture);
  assert.notEqual(first.runId, second.runId);
  assert.deepEqual(first.candidates, second.candidates);
  assert.deepEqual(first.searchStats, second.searchStats);
  assert.deepEqual(fixture, reordered);
  fixture.rooms.reverse();
  fixture.sessions.reverse();
  assert.deepEqual(fixture, before);
  assert.equal(new Set(first.candidates.map((candidate) => candidate.candidateId)).size, first.candidates.length);
  for (const candidate of first.candidates) {
    assert.equal(new Set(candidate.moves.map((move) => move.sessionId)).size, candidate.moves.length);
  }
});

test('three-move scoring rechecks the complete plan and explains cost 203.5', async () => {
  const fixture = loadFixture('two-displacement');
  const generated = await run(fixture);
  const raw = scoreRequest(fixture, generated.candidates);
  raw.candidates[0].moves.reverse();
  const before = structuredClone(raw);
  const response = await scoreCandidates(raw, createFixtureClients({ fixture }));
  const ranked = response.rankedCandidates[0];
  assert.equal(ranked.cost, 203.5);
  assert.equal(ranked.kind, 'chain');
  assert.equal(ranked.rank, 1);
  assert.equal(ranked.validationStatus, 'pending');
  assert.deepEqual(ranked.moves, fixture.expected.proposal.moves);
  assert.deepEqual(ranked.costBreakdown, {
    displacedExistingSessions: 2, timeChangedSessions: 0, buildingChangedSessions: 0, totalUnusedSeats: 35,
    weightedCosts: { displacedExistingSessions: 200, timeChangedSessions: 0, buildingChangedSessions: 0, totalUnusedSeats: 3.5 },
  });
  assert.deepEqual(raw, before);
  assert.equal(parseValidationProposal({
    scenarioId: fixture.scenarioId, scenarioRevision: fixture.scenarioRevision,
    facilitiesVersion: fixture.facilitiesVersion, ...raw.candidates[0],
  }).moves.length, 3);
});

test('a matching content ID cannot hide a wrong third move, timestamp or insufficient allowance', async () => {
  const fixture = loadFixture('two-displacement');
  const generated = await run(fixture);
  for (const change of [
    (raw) => { raw.allowedMoveCount = 1; },
    (raw) => { raw.candidates[0].moves[1].toRoomId = 'HALL_A'; },
    (raw) => { raw.candidates[0].moves[1].fromRoomId = 'ROOM_D'; },
    (raw) => { raw.candidates[0].moves[1].endAt = '2026-11-16T12:00:00+05:30'; },
    (raw) => { raw.candidates[0].moves[1].toRoomId = 'ROOM_C'; },
  ]) {
    const raw = scoreRequest(fixture, generated.candidates);
    change(raw);
    raw.candidates[0].candidateId = createCandidateId({ snapshot: fixture }, raw.candidates[0].moves);
    await assert.rejects(scoreCandidates(raw, createFixtureClients({ fixture })), { status: 422, code: 'INVALID_CANDIDATE' });
  }
  const changed = structuredClone(fixture);
  changed.rooms.find((room) => room.roomId === 'ROOM_D').seats = 29;
  await assert.rejects(scoreCandidates(scoreRequest(fixture, generated.candidates), createFixtureClients({ fixture: changed })), {
    status: 422, code: 'INVALID_CANDIDATE',
  });
});

test('scoring rejects an unrelated extra move even when every final room is feasible', async () => {
  const fixture = loadFixture('single-relocation');
  fixture.request.allowedMoveCount = 2;
  fixture.rooms.push({ ...structuredClone(fixture.rooms.find((room) => room.roomId === 'ROOM_C')), roomId: 'ROOM_D' });
  fixture.sessions.push(booking(fixture, 'S003', 'ROOM_D', 30, '13:00', '14:00'));
  const extra = fixture.sessions.find((session) => session.sessionId === 'S003');
  const moves = [...fixture.expected.proposal.moves, {
    sessionId: extra.sessionId, fromRoomId: extra.roomId, toRoomId: 'ROOM_C', startAt: extra.startAt, endAt: extra.endAt,
  }];
  const input = await prepareAllocationInput(fixture.request, createFixtureClients({ fixture }));
  assert.equal(inspectFinalAssignment(input, moves).eligible, true);
  const candidate = { candidateId: createCandidateId(input, moves), moves };
  await assert.rejects(scoreCandidates(scoreRequest(fixture, [candidate]), createFixtureClients({ fixture })), {
    status: 422, code: 'INVALID_CANDIDATE',
  });
});

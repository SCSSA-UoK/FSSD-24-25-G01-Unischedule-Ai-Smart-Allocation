const http = require('node:http');
const { once } = require('node:events');
const { parseValidationProposal } = require('../../validation/platform-validation');
const { rankCandidates } = require('../../algorithms/candidate-scoring');
const { inspectFinalAssignment } = require('../../algorithms/room-plan');

// Owned loopback CONTRACT peers with synthetic dated data. These are not the
// team's Platform/Facilities implementations and cannot establish their readiness.
const credentials = Object.freeze({
  platformToken: 'owned-platform-contract-test-token',
  facilitiesToken: 'owned-facilities-contract-test-token',
});
const scenarioIds = Object.freeze({
  direct: 'contract-direct-2601', swap: 'contract-swap-2601', noMatch: 'contract-empty-2601',
});
const roomIds = Object.freeze({ small: 'CONTRACT_ROOM_45', hall: 'CONTRACT_HALL_80', free: 'CONTRACT_ROOM_70' });
const initialRevision = 7;
const initialFacilitiesVersion = 'contract-physical-v1';
const interval = (date) => ({ startAt: `${date}T09:00:00+05:30`, endAt: `${date}T11:00:00+05:30` });
const session = (sessionId, roomId, registeredStudents, date) => ({
  sessionId, roomId, registeredStudents, lecturerId: `L_${sessionId}`, studentGroupId: `G_${sessionId}`,
  requiredFacilities: ['projector'], requiredWorkingComputers: 0, ...interval(date),
});
const rooms = [
  { roomId: roomIds.small, seats: 45, features: ['projector'], usableComputers: 0, building: 'Contract Building' },
  { roomId: roomIds.hall, seats: 80, features: ['projector'], usableComputers: 0, building: 'Contract Building' },
  { roomId: roomIds.free, seats: 70, features: ['projector'], usableComputers: 0, building: 'Contract Building' },
];
const closure = (restrictionId, roomId, date) => ({
  restrictionId, roomId, kind: 'closure', ...interval(date), unavailableFacilities: [], usableComputers: null,
  reason: 'Explicit synthetic closure for the owned contract test.',
});
const restrictions = [
  closure('contract-direct-closure', roomIds.hall, '2027-01-04'),
  closure('contract-empty-hall-closure', roomIds.hall, '2027-01-06'),
  closure('contract-empty-room-closure', roomIds.free, '2027-01-06'),
];
const scenarios = [
  { key: 'direct', scenarioId: scenarioIds.direct, name: 'Contract direct room', affectedSessionId: 'CONTRACT_DIRECT_TARGET',
    sessions: [session('CONTRACT_DIRECT_TARGET', null, 60, '2027-01-04')] },
  { key: 'swap', scenarioId: scenarioIds.swap, name: 'Contract literal swap', affectedSessionId: 'CONTRACT_SWAP_TARGET',
    sessions: [session('CONTRACT_SWAP_TARGET', roomIds.hall, 60, '2027-01-05'), session('CONTRACT_SWAP_OTHER', roomIds.free, 50, '2027-01-05')] },
  { key: 'noMatch', scenarioId: scenarioIds.noMatch, name: 'Contract no matching room', affectedSessionId: 'CONTRACT_EMPTY_TARGET',
    sessions: [session('CONTRACT_EMPTY_TARGET', null, 60, '2027-01-06')] },
];

function json(response, status, body) {
  response.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  response.end(JSON.stringify(body));
}

async function listen(handler) {
  const server = http.createServer((incoming, response) => {
    incoming.on('error', () => {});
    response.on('error', () => {});
    Promise.resolve(handler(incoming, response)).catch(() => {
      if (!response.headersSent) json(response, 500, { code: 'CONTRACT_PEER_FAILURE' });
      else response.destroy();
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return { server, url: `http://127.0.0.1:${server.address().port}` };
}

async function readProposal(incoming) {
  const chunks = [];
  let length = 0;
  for await (const chunk of incoming) {
    length += chunk.length;
    if (length > 100 * 1024) throw new Error('Contract request too large.');
    chunks.push(chunk);
  }
  return parseValidationProposal(JSON.parse(Buffer.concat(chunks).toString('utf8')));
}

async function startLiveContractPeers() {
  const state = {
    revision: initialRevision, facilitiesVersion: initialFacilitiesVersion,
    roomsVersion: null, restrictionsVersion: null,
    platformHttpStatus: 200, facilitiesHttpStatus: 200,
    platformDisconnected: false, facilitiesDisconnected: false,
    validationHttpStatus: 200, validationStatus: 'valid', validationTimeOffsetMs: 0,
    onValidate: null,
  };
  const requests = [];
  const platformSnapshot = (scenario) => ({
    mode: 'live', scenarioId: scenario.scenarioId, scenarioRevision: state.revision, timezone: 'Asia/Colombo',
    constraints: { allowTimeChanges: false, lecturerUnavailability: [], studentGroupUnavailability: [] },
    sessions: structuredClone(scenario.sessions),
  });
  const snapshots = () => structuredClone({
    scenarios: scenarios.map(platformSnapshot),
    facilities: { mode: 'live', facilitiesVersion: state.facilitiesVersion, rooms, restrictions },
  });
  const requestFor = (key) => {
    const scenario = scenarios.find((item) => item.key === key);
    if (!scenario) throw new Error('Unknown owned contract scenario.');
    return {
      scenarioId: scenario.scenarioId, scenarioRevision: state.revision, affectedSessionId: scenario.affectedSessionId,
      allowedMoveCount: key === 'swap' ? 1 : 0, limits: { maxCandidates: 10, timeoutMs: 2000 },
    };
  };
  function recordRequest(provider, incoming) {
    const accepted = incoming.headers.authorization === `Bearer ${credentials[`${provider}Token`]}`;
    const entry = { provider, method: incoming.method, path: incoming.url, authorized: accepted };
    requests.push(entry);
    return entry;
  }
  function validationConflicts(proposal, scenario) {
    const snapshot = { ...platformSnapshot(scenario), facilitiesVersion: state.facilitiesVersion, rooms, restrictions };
    const input = {
      mode: 'live', request: { ...requestFor(scenario.key), allowedMoveCount: 2 }, snapshot,
      affectedSession: snapshot.sessions.find((item) => item.sessionId === scenario.affectedSessionId),
    };
    try {
      // The peer checks the COMPLETE assignment and content identity. It never grants
      // validity merely because the submitted proposal can be echoed back.
      rankCandidates(input, [{ candidateId: proposal.candidateId, moves: proposal.moves }]);
      return [];
    } catch {
      try {
        const checks = inspectFinalAssignment(input, proposal.moves).checks;
        const conflicts = checks.flatMap((check) => check.reasons.map((reason) => ({
          code: reason.code, message: reason.message, sessionIds: [check.sessionId],
        })));
        if (conflicts.length) return conflicts;
      } catch {}
      return [{ code: 'CONTRACT_PLAN_INVALID', message: 'The complete synthetic plan does not match its source or room constraints.', sessionIds: proposal.moves.map((move) => move.sessionId) }];
    }
  }

  const platform = await listen(async (incoming, response) => {
    const entry = recordRequest('platform', incoming);
    if (!entry.authorized) return json(response, 401, { code: 'CONTRACT_AUTH_REQUIRED' });
    if (state.platformDisconnected) return incoming.socket.destroy();
    if (incoming.method === 'GET') {
      if (state.platformHttpStatus !== 200) return json(response, state.platformHttpStatus, { code: 'CONTRACT_INPUT_UNAVAILABLE' });
      if (incoming.url === '/api/scenarios') return json(response, 200, {
        mode: 'live', scenarios: scenarios.map(({ scenarioId, name, affectedSessionId }) => ({ scenarioId, name, affectedSessionId })),
      });
      if (incoming.url === '/api/reference-sessions') return json(response, 200, []);
      if (incoming.url === '/api/reference-data/status') return json(response, 200, { lecturers: 0, referenceSessions: 0, courseAssociations: 0, officialTimetable: false });
      const scenario = scenarios.find((item) => incoming.url === `/api/scenarios/${item.scenarioId}/sessions`);
      return scenario ? json(response, 200, platformSnapshot(scenario)) : json(response, 404, { code: 'CONTRACT_SCENARIO_NOT_FOUND' });
    }
    const scenario = scenarios.find((item) => incoming.url === `/api/scenarios/${item.scenarioId}/validate`);
    if (incoming.method !== 'POST' || !scenario) return json(response, 405, { code: 'CONTRACT_WRITES_FORBIDDEN' });
    if (state.validationHttpStatus !== 200) return json(response, state.validationHttpStatus, { code: 'CONTRACT_VALIDATION_UNAVAILABLE' });
    let proposal;
    try { proposal = await readProposal(incoming); } catch { return json(response, 422, { code: 'CONTRACT_INVALID_PROPOSAL' }); }
    entry.proposal = structuredClone(proposal);
    if (proposal.scenarioId !== scenario.scenarioId) return json(response, 422, { code: 'CONTRACT_SCENARIO_MISMATCH' });
    if (proposal.scenarioRevision !== state.revision || proposal.facilitiesVersion !== state.facilitiesVersion) {
      return json(response, 409, { code: 'CONTRACT_STALE_INPUTS' });
    }
    const conflicts = validationConflicts(proposal, scenario);
    if (!conflicts.length && state.validationStatus === 'invalid') conflicts.push({
      code: 'CONTRACT_LECTURER_CONFLICT', message: 'Controlled synthetic lecturer conflict for the owned contract test.', sessionIds: [scenario.affectedSessionId],
    });
    const evidence = {
      ...proposal, validationStatus: conflicts.length ? 'invalid' : state.validationStatus,
      validationReference: `contract-assessment-${requests.filter((item) => item.proposal).length}`,
      validatedAt: new Date(Date.now() + state.validationTimeOffsetMs).toISOString().replace(/\.\d{3}Z$/, 'Z'), conflicts,
    };
    state.onValidate?.(proposal, evidence);
    return json(response, 200, evidence);
  });
  let facilities;
  const closing = new Map();
  const closeProvider = (name) => {
    const peer = name === 'platform' ? platform : name === 'facilities' ? facilities : undefined;
    if (!peer) return Promise.reject(new Error('Unknown owned provider.'));
    if (!closing.has(name)) closing.set(name, new Promise((resolve, reject) => {
      peer.server.closeAllConnections();
      peer.server.close((error) => error ? reject(error) : resolve());
    }));
    return closing.get(name);
  };
  try {
    facilities = await listen((incoming, response) => {
      const entry = recordRequest('facilities', incoming);
      if (!entry.authorized) return json(response, 401, { code: 'CONTRACT_AUTH_REQUIRED' });
      if (state.facilitiesDisconnected) return incoming.socket.destroy();
      if (state.facilitiesHttpStatus !== 200) return json(response, state.facilitiesHttpStatus, { code: 'CONTRACT_INPUT_UNAVAILABLE' });
      if (incoming.method !== 'GET') return json(response, 405, { code: 'CONTRACT_WRITES_FORBIDDEN' });
      if (incoming.url === '/facilities/rooms') return json(response, 200, {
        mode: 'live', facilitiesVersion: state.roomsVersion ?? state.facilitiesVersion, rooms: structuredClone(rooms),
      });
      if (incoming.url === '/facilities/restrictions') return json(response, 200, {
        mode: 'live', facilitiesVersion: state.restrictionsVersion ?? state.facilitiesVersion, restrictions: structuredClone(restrictions),
      });
      return json(response, 404, { code: 'CONTRACT_RESOURCE_NOT_FOUND' });
    });
  } catch (error) {
    await closeProvider('platform');
    throw error;
  }
  return {
    platformUrl: platform.url, facilitiesUrl: facilities.url, credentials, scenarioIds, roomIds,
    state, requests, snapshots, requestFor, disconnectProvider: closeProvider,
    async close() { await Promise.all([closeProvider('platform'), closeProvider('facilities')]); },
  };
}

module.exports = { startLiveContractPeers };

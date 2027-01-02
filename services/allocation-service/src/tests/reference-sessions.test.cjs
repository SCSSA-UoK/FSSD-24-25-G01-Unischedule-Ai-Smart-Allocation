const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { once } = require('node:events');
const request = require('supertest');
const { createApp } = require('../app');
const { PlatformReferenceClient, createReferenceClientFromEnv } = require('../clients/platform-reference-client');
const { projectReferenceData, getReferenceSessions } = require('../services/reference-sessions');

const PRIVATE_MARKER = 'PRIVATE_REFERENCE_DETAIL';
const TOKEN = 'owned-reference-test-token';
const fixedNow = () => new Date('2026-12-09T10:00:00.000Z');

function row(changes = {}) {
  return {
    id: 'reference-001', originalSessionId: 'session-001', academicYear: '2026-2027', semester: '1', yearOfStudy: 2,
    dayOfWeek: 'MONDAY', startTime: '09:00', endTime: '11:00', roomCode: 'ROOM_C', moduleCodes: ['TEST2001'],
    moduleTitle: 'Fictional reference module', sessionType: 'LECTURE', group: null,
    reportedLecturerIds: ['lecturer-001'], lecturerAssignmentStatus: 'reported',
    roomOccupancyKnown: true, studentGroupsVerified: false,
    sourceFile: `C:\\${PRIVATE_MARKER}\\imports\\reference.jsonl`, sourceRevision: 'source-r1',
    simulationOnly: true, facultyAuthorizedForLiveUse: false,
    reportedLecturerNames: [PRIVATE_MARKER], email: 'private-reference@example.invalid',
    sourceNotes: PRIVATE_MARKER, readiness: { canSearch: true },
    ...changes,
  };
}

function data(sessions = [row()], status = {}) {
  return {
    sessions,
    status: { lecturers: 143, referenceSessions: sessions.length, courseAssociations: 28, officialTimetable: false, ...status },
  };
}

async function peer(t, respond) {
  const calls = [];
  const server = http.createServer((incoming, outgoing) => {
    calls.push({ method: incoming.method, path: incoming.url, authorization: incoming.headers.authorization });
    respond(incoming, outgoing);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); }));
  return { origin: `http://127.0.0.1:${server.address().port}`, calls };
}

function json(outgoing, value, status = 200) {
  outgoing.writeHead(status, { 'content-type': 'application/json' });
  outgoing.end(JSON.stringify(value));
}

test('reference projection retains every real-shaped row and all provenance revisions without creating allocation facts', () => {
  const source = data(Array.from({ length: 55 }, (_, index) => row({
    id: `reference-${index + 1}`, sourceRevision: `source-r${index % 4 + 1}`,
  })));
  const original = structuredClone(source);
  const result = projectReferenceData(source, { now: fixedNow });
  assert.equal(result.source, 'platform-reference');
  assert.equal(result.purpose, 'reference-only');
  assert.equal(result.fetchedAt, fixedNow().toISOString());
  assert.deepEqual(result.counts, { lecturers: 143, referenceSessions: 55, courseAssociations: 28, receivedSessions: 55 });
  assert.equal(result.countMatchesReported, true);
  assert.equal(new Set(result.sessions.map((session) => session.sourceRevision)).size, 4);
  assert.ok(result.sessions.every((session) => session.readiness.canSearch === false));
  assert.ok(result.sessions.every((session) => session.readiness.missing.some((missing) => missing.code === 'ENROLLMENT_REQUIRED')));
  for (const unexpected of ['scenarioRevision', 'startAt', 'endAt', 'candidates']) {
    assert.equal(result.sessions[0][unexpected], undefined);
  }
  for (const unknown of ['editVersion', 'registeredStudents', 'requiredFacilities', 'requiredWorkingComputers', 'studentGroupIds']) {
    assert.equal(result.sessions[0][unknown], null);
  }
  assert.deepEqual(source, original);
});

test('projection strips names, email, raw source notes and directory paths while preserving safe fields', () => {
  const result = projectReferenceData(data(), { now: fixedNow });
  assert.equal(result.sessions[0].sourceFile, 'reference.jsonl');
  assert.equal(result.sessions[0].sourceNotes, undefined);
  assert.equal(result.sessions[0].reportedLecturerNames, undefined);
  assert.equal(result.sessions[0].email, undefined);
  assert.deepEqual(result.sessions[0].reportedLecturerIds, ['lecturer-001']);
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE_REFERENCE_DETAIL|private-reference@example\.invalid/);
  assert.equal(projectReferenceData(data([row({ sourceFile: '/private/user/reference.csv' })])).sessions[0].sourceFile, 'reference.csv');
});

test('false and unknown source flags stay distinct and even true flags never manufacture readiness', () => {
  const unknown = row({ id: 'unknown', roomCode: null });
  for (const name of ['roomOccupancyKnown', 'studentGroupsVerified', 'simulationOnly', 'facultyAuthorizedForLiveUse']) delete unknown[name];
  const result = projectReferenceData(data([
    row({ id: 'false', roomOccupancyKnown: false, studentGroupsVerified: false, simulationOnly: false, facultyAuthorizedForLiveUse: false }),
    unknown,
    row({ id: 'true', roomOccupancyKnown: true, studentGroupsVerified: true, simulationOnly: true, facultyAuthorizedForLiveUse: true }),
  ]));
  for (const name of ['roomOccupancyKnown', 'studentGroupsVerified', 'simulationOnly', 'facultyAuthorizedForLiveUse']) {
    assert.equal(result.sessions[0][name], false);
    assert.equal(result.sessions[1][name], null);
    assert.equal(result.sessions[2][name], true);
  }
  assert.ok(result.sessions.every((session) => session.readiness.canSearch === false));
  assert.ok(result.sessions[1].readiness.missing.some((missing) => missing.code === 'ROOM_OCCUPANCY_UNVERIFIED'));
});

test('nullable fields remain unknown and list defaults cannot become a complete timetable claim', () => {
  const result = projectReferenceData({ sessions: [{ id: 'minimal-reference' }], status: {} });
  assert.equal(result.officialTimetable, null);
  assert.deepEqual(result.counts, { lecturers: null, referenceSessions: null, courseAssociations: null, receivedSessions: 1 });
  assert.equal(result.countMatchesReported, false);
  assert.equal(result.sessions[0].dayOfWeek, null);
  assert.equal(result.sessions[0].roomCode, null);
  assert.deepEqual(result.sessions[0].reportedLecturerIds, []);
  assert.match(result.warnings.join(' '), /completeness is unknown/);
});

test('newly recorded requirements preserve explicit zero and empty lists while remaining reference-only', () => {
  const source = data([row({
    editVersion: 4, registeredStudents: 60, requiredFacilities: [], requiredWorkingComputers: 0,
    studentGroupIds: ['G1', 'G2'], studentGroupsVerified: true,
  })]);
  const original = structuredClone(source);
  const result = projectReferenceData(source);
  const session = result.sessions[0];
  assert.equal(session.editVersion, 4);
  assert.equal(session.registeredStudents, 60);
  assert.deepEqual(session.requiredFacilities, []);
  assert.equal(session.requiredWorkingComputers, 0);
  assert.deepEqual(session.studentGroupIds, ['G1', 'G2']);
  assert.equal(session.readiness.canSearch, false);
  const reasons = session.readiness.missing.map((reason) => reason.code);
  assert.ok(!reasons.includes('ENROLLMENT_REQUIRED'));
  assert.ok(!reasons.includes('SESSION_REQUIREMENTS_REQUIRED'));
  for (const remaining of ['DATED_OCCURRENCE_REQUIRED', 'VERIFIED_ROOM_FACTS_REQUIRED', 'VERSIONED_SCENARIO_REQUIRED', 'LECTURER_CONSTRAINTS_REQUIRED', 'STUDENT_GROUP_CONSTRAINTS_REQUIRED']) {
    assert.ok(reasons.includes(remaining));
  }
  assert.match(session.readiness.missing.find((reason) => reason.code === 'STUDENT_GROUP_CONSTRAINTS_REQUIRED').message, /dated availability/);
  assert.equal(session.scenarioRevision, undefined);
  assert.deepEqual(source, original);
});

test('partial requirements are distinguished from fully recorded requirements and absent values remain null', () => {
  const result = projectReferenceData(data([
    row({ id: 'partial', registeredStudents: 35, requiredFacilities: ['projector'] }),
    row({ id: 'unknown', editVersion: null, requiredFacilities: null, requiredWorkingComputers: null, studentGroupIds: null }),
  ]));
  const partial = result.sessions[0];
  assert.equal(partial.requiredWorkingComputers, null);
  assert.ok(!partial.readiness.missing.some((reason) => reason.code === 'ENROLLMENT_REQUIRED'));
  assert.ok(partial.readiness.missing.some((reason) => reason.code === 'SESSION_REQUIREMENTS_REQUIRED'));
  for (const key of ['editVersion', 'registeredStudents', 'requiredFacilities', 'requiredWorkingComputers', 'studentGroupIds']) {
    assert.equal(result.sessions[1][key], null);
  }
});

test('invalid requirement values and ambiguous identifier arrays cannot become displayed allocation facts', () => {
  for (const change of [
    { editVersion: -1 }, { editVersion: Number.MAX_SAFE_INTEGER + 1 },
    { registeredStudents: 0 }, { registeredStudents: 1.5 }, { registeredStudents: 100001 },
    { requiredWorkingComputers: -1 }, { requiredWorkingComputers: '0' },
    { requiredFacilities: ['projector', 'projector'] }, { requiredFacilities: ['not a canonical ID'] },
    { studentGroupIds: ['G1', 'G1'] }, { studentGroupIds: [{ id: 'G1' }] },
  ]) assert.throws(() => projectReferenceData(data([row(change)])), { status: 502, code: 'PLATFORM_REFERENCE_INVALID_RESPONSE' });
});

test('count mismatches and the existing 500-row endpoint cap produce independent warnings', () => {
  const mismatched = projectReferenceData(data([row()], { referenceSessions: 9 }));
  assert.equal(mismatched.countMatchesReported, false);
  assert.match(mismatched.warnings.join(' '), /differs from the reported/);
  const sessions = Array.from({ length: 500 }, (_, index) => row({ id: `cap-${index}` }));
  const capped = projectReferenceData(data(sessions));
  assert.equal(capped.countMatchesReported, true);
  assert.equal(capped.counts.receivedSessions, 500);
  assert.match(capped.warnings.join(' '), /caps lists at 500/);
  assert.match(capped.warnings.join(' '), /count agreement does not prove/);
  assert.equal(projectReferenceData(data([], { referenceSessions: 0 })).countMatchesReported, true);
});

test('malformed and duplicate IDs or invalid typed metadata fail as an unusable source, without partial projection', () => {
  for (const invalid of [
    data([row({ id: '' })]), data([row({ id: '../private' })]), data([row({ id: { $ne: null } })]),
    data([row(), row()]), data([row({ reportedLecturerIds: ['../invalid'] })]),
    data([row({ roomOccupancyKnown: 'false' })]), data([row({ yearOfStudy: -1 })]),
    data([row()], { referenceSessions: '55' }), data([row()], { lecturers: -1 }),
    data(Array.from({ length: 501 }, (_, index) => row({ id: `too-many-${index}` }))),
  ]) assert.throws(() => projectReferenceData(invalid), { status: 502, code: 'PLATFORM_REFERENCE_INVALID_RESPONSE' });
});

test('real HTTP reads use only the fixed reference paths, optional authentication and project no private fields', async (t) => {
  const source = data();
  const platform = await peer(t, (incoming, outgoing) => json(outgoing,
    incoming.url === '/api/reference-sessions' ? source.sessions : source.status));
  const anonymous = new PlatformReferenceClient({ baseUrl: platform.origin });
  assert.equal((await getReferenceSessions(anonymous)).sessions.length, 1);
  assert.ok(platform.calls.every((call) => call.authorization === undefined));
  platform.calls.length = 0;
  const client = new PlatformReferenceClient({ baseUrl: platform.origin, serviceToken: TOKEN });
  const result = await getReferenceSessions(client);
  assert.deepEqual(platform.calls.map((call) => [call.method, call.path]).sort(), [
    ['GET', '/api/reference-data/status'], ['GET', '/api/reference-sessions'],
  ]);
  assert.ok(platform.calls.every((call) => call.authorization === `Bearer ${TOKEN}`));
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE_REFERENCE_DETAIL|owned-reference-test-token/);
});

test('catalogue HTTP is traced, no-store and never saves runs or calls the scheduling clients', async () => {
  const source = data();
  let reads = 0;
  const app = createApp({
    referenceClient: { async getReferenceData() { reads++; return source; } },
    runStore: { async save() { throw Error('Reference GET must not persist.'); } },
    clients: {
      platformClient: { async getScenarioSnapshot() { throw Error('Reference GET must not use allocation snapshots.'); } },
      facilitiesClient: { async getRoomSnapshot() { throw Error('Reference GET must not read physical data.'); } },
    },
  });
  const result = await request(app).get('/allocation/reference-sessions').expect(200);
  assert.equal(reads, 1);
  assert.equal(result.headers['cache-control'], 'no-store');
  assert.ok(result.headers['x-request-id']);
  assert.equal(result.headers['x-allocation-run-id'], undefined);
  assert.equal(result.headers.location, undefined);
  assert.equal(result.body.source, 'platform-reference');
  assert.equal(result.body.sessions[0].readiness.canSearch, false);
});

test('query-selected sources are rejected before any read and omitted clients stay offline', async () => {
  let reads = 0;
  const app = createApp({ referenceClient: { async getReferenceData() { reads++; return data(); } } });
  for (const query of ['?url=http://127.0.0.1:9', '?day=MONDAY', '?limit=10000']) {
    await request(app).get(`/allocation/reference-sessions${query}`).expect(422);
  }
  assert.equal(reads, 0);
  const unavailable = await request(createApp()).get('/allocation/reference-sessions').expect(503);
  assert.equal(unavailable.body.code, 'PLATFORM_REFERENCE_UNAVAILABLE');
  assert.equal(unavailable.headers['cache-control'], 'no-store');
  assert.equal(unavailable.body.traceId, unavailable.headers['x-request-id']);
});

test('upstream authentication and HTTP failures cannot become a successful empty reference catalogue', async (t) => {
  let status = 401;
  const platform = await peer(t, (incoming, outgoing) => json(outgoing, { message: `${PRIVATE_MARKER} ${TOKEN}` }, status));
  const app = createApp({ referenceClient: new PlatformReferenceClient({ baseUrl: platform.origin, serviceToken: TOKEN }) });
  for (status of [401, 403, 404, 500]) {
    const result = await request(app).get('/allocation/reference-sessions').expect(503);
    assert.equal(result.body.code, [401, 403].includes(status) ? 'PLATFORM_REFERENCE_AUTH_FAILED' : 'PLATFORM_REFERENCE_UNAVAILABLE');
    assert.equal(result.body.sessions, undefined);
    assert.doesNotMatch(JSON.stringify(result.body), /PRIVATE_REFERENCE_DETAIL|owned-reference-test-token/);
  }
});

test('a failed status endpoint rejects the combined read rather than silently inventing totals', async (t) => {
  const platform = await peer(t, (incoming, outgoing) => {
    if (incoming.url === '/api/reference-data/status') return json(outgoing, {}, 404);
    json(outgoing, []);
  });
  await assert.rejects(getReferenceSessions(new PlatformReferenceClient({ baseUrl: platform.origin })), {
    status: 503, code: 'PLATFORM_REFERENCE_UNAVAILABLE',
  });
});

test('malformed JSON and non-JSON responses become sanitized protocol failures', async (t) => {
  let type = 'application/json';
  const platform = await peer(t, (incoming, outgoing) => {
    outgoing.writeHead(200, { 'content-type': type }); outgoing.end(PRIVATE_MARKER);
  });
  for (type of ['application/json', 'text/plain']) {
    await assert.rejects(getReferenceSessions(new PlatformReferenceClient({ baseUrl: platform.origin })), (error) => {
      assert.equal(error.status, 502);
      assert.equal(error.code, 'PLATFORM_REFERENCE_INVALID_RESPONSE');
      assert.ok(!error.message.includes(PRIVATE_MARKER));
      return true;
    });
  }
});

test('redirects are rejected without forwarding reference credentials to the destination', async (t) => {
  const destination = await peer(t, (incoming, outgoing) => json(outgoing, []));
  const platform = await peer(t, (incoming, outgoing) => {
    outgoing.writeHead(302, { location: `${destination.origin}/private` }); outgoing.end();
  });
  await assert.rejects(new PlatformReferenceClient({ baseUrl: platform.origin, serviceToken: TOKEN }).getReferenceData(), {
    status: 503, code: 'PLATFORM_REFERENCE_UNAVAILABLE',
  });
  assert.equal(destination.calls.length, 0);
});

test('response byte limits reject declared and streamed oversized data and cancel unused bodies', async () => {
  for (const declared of [true, false]) {
    let cancelled = 0;
    const client = new PlatformReferenceClient({ baseUrl: 'https://platform.example.test', fetchImpl: async (url) => {
      if (url.pathname.endsWith('/status')) return Response.json(data().status);
      const stream = new ReadableStream({
        start(controller) { if (!declared) controller.enqueue(new Uint8Array(5 * 1024 * 1024 + 1)); },
        cancel() { cancelled++; },
      });
      return new Response(stream, { headers: {
        'content-type': 'application/json', ...(declared ? { 'content-length': String(5 * 1024 * 1024 + 1) } : {}),
      } });
    } });
    await assert.rejects(client.getReferenceData(), { status: 502, code: 'PLATFORM_REFERENCE_INVALID_RESPONSE' });
    assert.equal(cancelled, 1);
  }
});

test('the combined deadline covers missing headers and a stalled body', { timeout: 2000 }, async (t) => {
  let bodyOnly = false;
  const platform = await peer(t, (incoming, outgoing) => {
    if (incoming.url.endsWith('/status')) return json(outgoing, data().status);
    if (bodyOnly) { outgoing.writeHead(200, { 'content-type': 'application/json' }); outgoing.write('['); }
  });
  const client = new PlatformReferenceClient({ baseUrl: platform.origin, timeoutMs: 30 });
  await assert.rejects(client.getReferenceData(), { status: 504, code: 'PLATFORM_REFERENCE_TIMEOUT' });
  bodyOnly = true;
  await assert.rejects(client.getReferenceData(), { status: 504, code: 'PLATFORM_REFERENCE_TIMEOUT' });
});

test('a non-cooperative fetch and caller cancellation are bounded independently of peer cooperation', { timeout: 1000 }, async () => {
  const client = new PlatformReferenceClient({
    baseUrl: 'https://platform.example.test', timeoutMs: 10, fetchImpl: () => new Promise(() => {}),
  });
  await assert.rejects(client.getReferenceData(), { status: 504, code: 'PLATFORM_REFERENCE_TIMEOUT' });
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(client.getReferenceData({ signal: controller.signal }), { status: 504, code: 'PLATFORM_REFERENCE_TIMEOUT' });
});

test('unexpected internal read errors are sanitized instead of exposing connection details', async () => {
  const response = await request(createApp({ referenceClient: {
    async getReferenceData() { throw Error(`${PRIVATE_MARKER} ${TOKEN}`); },
  } })).get('/allocation/reference-sessions').expect(503);
  assert.equal(response.body.code, 'PLATFORM_REFERENCE_UNAVAILABLE');
  assert.doesNotMatch(JSON.stringify(response.body), /PRIVATE_REFERENCE_DETAIL|owned-reference-test-token/);
});

test('factory precedence and validation never depend on private environment files or enable canonical live allocation', () => {
  assert.equal(createReferenceClientFromEnv({}).origin, 'http://127.0.0.1:8081');
  assert.equal(createReferenceClientFromEnv({ PLATFORM_BASE_URL: 'http://localhost:8082' }).origin, 'http://localhost:8082');
  const env = { ALLOCATION_REFERENCE_PLATFORM_URL: 'https://reference.example.test', PLATFORM_BASE_URL: 'invalid-private-value' };
  const original = { ...env };
  assert.equal(createReferenceClientFromEnv(env).origin, 'https://reference.example.test');
  assert.deepEqual(env, original);
  for (const baseUrl of ['http://external.example.test', 'https://private-user:private-pass@example.test', 'https://example.test/path', 'https://example.test?query=1', 'invalid']) {
    assert.throws(() => new PlatformReferenceClient({ baseUrl }), (error) => !/private-user|private-pass/.test(error.message));
  }
  for (const timeout of ['0', '10001', '1.5', 'invalid']) {
    assert.throws(() => createReferenceClientFromEnv({ ALLOCATION_REFERENCE_TIMEOUT_MS: timeout }), /Reference timeout/);
  }
  assert.throws(() => createReferenceClientFromEnv({ PLATFORM_SERVICE_TOKEN: 'bad\ntoken' }), /header-safe/);
});

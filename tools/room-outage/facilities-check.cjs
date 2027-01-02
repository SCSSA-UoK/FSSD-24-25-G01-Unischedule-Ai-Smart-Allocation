const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');

const repositoryRoot = path.resolve(__dirname, '../..');
const facilitiesRoot = 'services/facilities-service/src/';
const sourceFiles = [
  `${facilitiesRoot}app.js`,
  `${facilitiesRoot}services/allocation-publication.js`,
  `${facilitiesRoot}services/reference-check.js`,
  'shared/room-code.mjs',
];

function git(args) {
  return execFileSync('git', args, {
    cwd: repositoryRoot, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'],
  }).trimEnd();
}

function facilitiesSource(ref) {
  if (typeof ref !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(ref)) {
    throw new Error('Supply an explicit Facilities Git ref using letters, digits, dots, slashes, underscores or hyphens.');
  }
  let commit;
  try { commit = git(['rev-parse', '--verify', `${ref}^{commit}`]); }
  catch { throw new Error(`Facilities ref ${ref} is unavailable. Fetch the agreed Facilities branch before running this check.`); }
  const requireDependency = createRequire(path.join(repositoryRoot, 'services/facilities-service/package.json'));
  const cache = new Map();

  function load(file) {
    if (!sourceFiles.includes(file)) throw new Error(`Facilities compatibility check does not permit source import ${file}.`);
    if (cache.has(file)) return cache.get(file).exports;
    let source;
    try { source = git(['show', `${commit}:${file}`]); }
    catch { throw new Error(`Facilities ref ${ref} does not provide ${file}; its Allocation API is not ready for this check.`); }
    if (file === 'shared/room-code.mjs') {
      // This one pure ESM helper has one known named export. Execute its selected
      // tracked source rather than silently importing a different checkout.
      source = source.replace(/^export const normalizeRoomCode = /m, 'const normalizeRoomCode = ');
      if (/\bexport\b/.test(source) || !source.includes('const normalizeRoomCode = ')) {
        throw new Error('The selected room-code helper changed its module contract; update this check explicitly.');
      }
      source += '\nmodule.exports = { normalizeRoomCode };';
    }
    const loaded = { exports: {} };
    cache.set(file, loaded);
    const selectedRequire = (name) => {
      if (name.startsWith('.')) {
        const relative = path.posix.normalize(path.posix.join(path.posix.dirname(file), name));
        return load(path.posix.extname(relative) ? relative : `${relative}.js`);
      }
      if (!['express', 'mongoose', 'node:crypto'].includes(name)) {
        throw new Error(`The selected Facilities app requires unsupported dependency ${name}; no substitute will be used.`);
      }
      try { return requireDependency(name); }
      catch { throw new Error(`Install Facilities dependencies before this check: npm ci --prefix services/facilities-service (${name}).`); }
    };
    const filename = path.join(repositoryRoot, file);
    const wrapper = vm.runInThisContext(`(function(exports, require, module, __filename, __dirname) {\n${source}\n})`, { filename });
    wrapper(loaded.exports, selectedRequire, loaded, filename, path.dirname(filename));
    return loaded.exports;
  }

  load(`${facilitiesRoot}services/allocation-publication.js`);
  const { createApp } = load(`${facilitiesRoot}app.js`);
  if (typeof createApp !== 'function') throw new Error('The selected Facilities source does not export createApp.');
  return { createApp, commit };
}

function publicationFor(fixture) {
  assert.match(fixture.provenance, /synthetic/i, 'Only an explicitly synthetic fixture may be published by this check.');
  return {
    _id: 'current', restrictionCoverage: 'complete',
    rooms: fixture.rooms.map(room => ({
      code: fixture.roomLabels[room.roomId], platformRoomId: room.roomId, capacity: room.seats,
      equipment: [...room.features], workingComputers: room.usableComputers, building: room.building,
    })).concat(fixture.unpublished),
    restrictions: fixture.restrictions.map(restriction => ({
      ...structuredClone(restriction),
      startAt: new Date(restriction.startAt).toISOString().replace('.000Z', 'Z'),
      endAt: new Date(restriction.endAt).toISOString().replace('.000Z', 'Z'),
    })),
  };
}

async function runFacilitiesCheck({ ref = 'origin/feature/facilities-allocation-api', fixture } = {}) {
  fixture ??= require('./fixture.cjs').createFixture('direct');
  const fixtureBefore = structuredClone(fixture);
  const baselinePublication = publicationFor(fixture);
  let publication = structuredClone(baselinePublication);
  const { createApp, commit } = facilitiesSource(ref);
  const { FacilitiesSnapshotClient } = require('../../services/allocation-service/src/clients/live-input-clients');
  const { generateDirectCandidates } = require('../../services/allocation-service/src/services/generate-direct-candidates');
  const { scoreCandidates } = require('../../services/allocation-service/src/services/score-candidates');
  const { evaluateRoomChecks } = require('../../services/allocation-service/src/algorithms/room-checks');
  const checks = [];
  const requests = [];
  const serviceToken = `synthetic-facilities-${randomUUID()}`;
  const db = { collection(name) {
    assert.equal(name, 'allocation_publications', 'Only the injected synthetic publication may be read.');
    return { async findOne(query) {
      assert.deepEqual(query, { _id: 'current' });
      return structuredClone(publication);
    } };
  } };
  const server = createApp({ db, serviceToken }).listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => { server.once('listening', resolve); server.once('error', reject); });
  server.on('request', request => requests.push({ method: request.method, path: request.url }));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const facilitiesClient = new FacilitiesSnapshotClient({ baseUrl, serviceToken });
  const platformClient = { async getScenarioSnapshot() {
    return structuredClone({
      mode: 'live', scenarioId: fixture.scenarioId, scenarioRevision: fixture.scenarioRevision,
      timezone: fixture.timezone, constraints: fixture.constraints, sessions: fixture.sessions,
    });
  } };
  const clients = { platformClient, facilitiesClient };
  const pass = name => checks.push({ name, status: 'passed' });

  try {
    for (const endpoint of ['rooms', 'restrictions']) for (const authorization of [undefined, 'Bearer deliberately-wrong-synthetic-token']) {
      const response = await fetch(`${baseUrl}/facilities/${endpoint}`, {
        headers: authorization ? { authorization } : {}, signal: AbortSignal.timeout(5000),
      });
      assert.equal(response.status, 401, 'The selected Facilities app must reject absent/wrong service credentials.');
      await response.arrayBuffer();
    }
    pass('Facilities service authentication rejects missing and incorrect credentials');

    const snapshot = await facilitiesClient.getRoomSnapshot();
    assert.equal(snapshot.mode, 'live');
    assert.match(snapshot.facilitiesVersion, /^[a-f0-9]{64}$/);
    assert.deepEqual(snapshot.rooms.map(room => room.roomId).sort(), ['A11201', 'A11207', 'A7308', 'A7406']);
    const generated = await generateDirectCandidates(fixture.request, clients);
    assert.deepEqual(generated.candidates.map(candidate => candidate.moves[0].toRoomId), ['A11201']);
    assert.ok(generated.roomChecks.find(room => room.roomId === 'A7308').reasons.some(reason => reason.code === 'CAPACITY_EXCEEDED'));
    assert.ok(generated.reasons.some(reason => reason.includes('Current room A7406 was excluded')));
    const target = fixture.sessions.find(session => session.sessionId === fixture.request.affectedSessionId);
    const originalRoom = snapshot.rooms.find(room => room.roomId === target.roomId);
    assert.ok(evaluateRoomChecks(originalRoom, target, { sessions: fixture.sessions, restrictions: snapshot.restrictions })
      .reasons.some(reason => reason.code === 'ROOM_CLOSED'));
    pass('Actual Facilities HTTP facts feed Allocation: closure and undersized-room checks leave only A11201');

    assert.ok(generated.roomChecks.find(room => room.roomId === 'A11207').reasons.some(r => r.code === 'MISSING_FACILITY'));
    assert.equal(snapshot.rooms.some(room => room.roomId === 'A7309'), false);
    pass('No projector and unpublished unknown facts cannot enter the proposal');
    const check = session => evaluateRoomChecks(originalRoom, session, snapshot);
    for (const [start, end, closed] of [['08:00','09:00',false], ['08:59','09:01',true],
      ['11:59','12:01',true], ['12:00','13:00',false], ['14:00','15:00',false]]) {
      const at = time => '2027-01-11T' + time + ':00+05:30';
      assert.equal(check({ ...target, startAt: at(start), endAt: at(end) }).eligible, !closed);
    }
    pass('Only overlapping sessions are blocked by the half-open maintenance window');
    const lab = { ...snapshot.rooms.find(r => r.roomId === 'A11201'), features: ['projector', 'computers'], usableComputers: 20 };
    const labClass = { ...target, requiredWorkingComputers: 21 };
    assert.ok(evaluateRoomChecks(lab, labClass).reasons.some(r => r.code === 'INSUFFICIENT_COMPUTERS'));
    pass('A lab with too few working computers is unsuitable');
    publication.restrictions[0].endAt = '2027-01-11T07:00:00Z';
    const changedVersion = (await facilitiesClient.getRoomSnapshot()).facilitiesVersion;
    assert.notEqual(changedVersion, snapshot.facilitiesVersion);
    publication = structuredClone(baselinePublication);
    pass('Changing only maintenance end time changes the shared version');

    const scored = await scoreCandidates({
      ...fixture.request, facilitiesVersion: generated.facilitiesVersion,
      candidates: generated.candidates.map(({ candidateId, moves }) => ({ candidateId, moves })),
    }, clients);
    const destination = fixture.rooms.find(room => room.roomId === 'A11201');
    const expectedCost = (destination.seats - target.registeredStudents) / 10 + (destination.building === originalRoom.building ? 0 : 10);
    assert.equal(scored.rankedCandidates[0].cost, expectedCost);
    assert.equal(scored.rankedCandidates[0].validationStatus, 'pending');
    pass('Existing fixed scoring computes the direct cost without granting Platform validity');

    publication.rooms.find(room => room.platformRoomId === 'A7308').capacity = null;
    const partial = await facilitiesClient.getRoomSnapshot();
    assert.equal(partial.rooms.some(room => room.roomId === 'A7308'), false);
    const partialResponse = await fetch(`${baseUrl}/facilities/rooms`, {
      headers: { authorization: `Bearer ${serviceToken}` }, signal: AbortSignal.timeout(5000),
    });
    assert.equal(partialResponse.headers.get('x-facilities-missing-facts'), '2');
    await partialResponse.arrayBuffer();
    pass('Unknown capacity excludes that room and the real publisher reports its missing-fact count');
    publication = structuredClone(baselinePublication);

    publication.rooms.find(room => room.platformRoomId === 'A11201').capacity = 45;
    assert.deepEqual((await generateDirectCandidates(fixture.request, clients)).candidates, []);
    pass('No eligible room produces an empty search through the actual Facilities provider');
    publication = structuredClone(baselinePublication);

    for (const coverage of ['unknown', undefined]) {
      if (coverage) publication.restrictionCoverage = coverage;
      else delete publication.restrictionCoverage;
      await assert.rejects(generateDirectCandidates(fixture.request, clients),
        { status: 503, code: 'DEPENDENCY_UNAVAILABLE' });
    }
    pass('Missing and unknown coverage prevent search even for fully equipped rooms');
    publication = structuredClone(baselinePublication);

    let release;
    const changed = new Promise(resolve => { release = resolve; });
    const mismatchedClient = new FacilitiesSnapshotClient({ baseUrl, serviceToken, async fetchImpl(url, options) {
      if (url.pathname.endsWith('/rooms')) {
        const response = await fetch(url, options);
        publication.restrictions[0].endAt = '2027-01-11T07:00:00Z';
        release();
        return response;
      }
      await changed;
      return fetch(url, options);
    } });
    await assert.rejects(mismatchedClient.getRoomSnapshot(), { status: 409, code: 'STALE_FACILITIES' });
    pass('Two actual HTTP reads with different publication versions are rejected as stale');
    publication = structuredClone(baselinePublication);

    assert.deepEqual(fixture, fixtureBefore);
    assert.equal((await facilitiesClient.getRoomSnapshot()).facilitiesVersion, snapshot.facilitiesVersion);
    assert.ok(requests.every(request => request.method === 'GET' && /^\/facilities\/(rooms|restrictions)$/.test(request.path)));
    pass('Shared fixture remains unchanged and all Facilities requests are read-only');
    return {
      check: 'facilities-source-compatibility',
      provenance: { fixture: fixture.provenance, ref, commit, allocationCommit: git(['rev-parse', 'HEAD']), sourceFiles },
      publication: baselinePublication,
      checks,
      observed: { changedVersion, candidateRoomIds: generated.candidates.map(c => c.moves[0].toRoomId), cost: scored.rankedCandidates[0].cost,
        facilitiesVersion: snapshot.facilitiesVersion, requestCount: requests.length, databaseConnection: false },
      limitations: [
        'Selected tracked Facilities source is executed with an injected synthetic publication; no MongoDB or private .env is used.',
        'Platform snapshot in this focused compatibility check is the shared synthetic fixture, not the missing team Platform scenario API.',
        'The publication coverage assertion applies only to this controlled synthetic example, not verified campus availability.',
        'Direct search excludes its current room before destination roomChecks; the source-room closure is checked separately.',
      ],
    };
  } catch (error) {
    const failure = new Error(`Facilities source check failed at ${ref} (${commit}): ${error.message}`);
    failure.cause = error;
    throw failure;
  } finally {
    server.closeAllConnections();
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
}

module.exports = { runFacilitiesCheck, facilitiesSource, publicationFor };

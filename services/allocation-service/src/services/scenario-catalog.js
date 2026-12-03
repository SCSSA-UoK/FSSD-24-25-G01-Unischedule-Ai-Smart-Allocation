const {
  AllocationInputError, parseId, parseCandidateRequest,
  parsePlatformSnapshot, parseFacilitiesSnapshot, parseScenarioCatalog,
} = require('../validation/allocation-input');
const { FIXTURE_NAMES, loadFixture, createFixtureClients } = require('../clients/fixture-clients');
const { isLiveInputClients } = require('../clients/live-input-clients');

const SCENARIO_NAMES = {
  'direct-room': 'Direct room',
  'single-relocation': 'Single relocation',
  'single-swap': 'Room swap',
  'equipment-failure': 'Equipment failure',
  'no-solution': 'No solution',
  'two-displacement': 'Two-displacement chain',
  'multiple-options': 'Multiple room options',
};

function unavailable() {
  return new AllocationInputError(503, 'DEPENDENCY_UNAVAILABLE', 'Scenario or room data is unavailable.');
}

async function readDependency(read) {
  try {
    return await read();
  } catch (error) {
    if (error instanceof AllocationInputError) throw error;
    throw unavailable();
  }
}

async function getScenarioDetails(rawScenarioId, { platformClient, facilitiesClient }, {
  dependencyTimeoutMs = 5000,
} = {}) {
  const scenarioId = parseId(rawScenarioId);
  if (!Number.isInteger(dependencyTimeoutMs) || dependencyTimeoutMs < 1) {
    throw new RangeError('dependencyTimeoutMs must be a positive integer.');
  }
  let timer;
  try {
    const [platformData, facilitiesData] = await Promise.race([
      Promise.all([
        readDependency(() => platformClient.getScenarioSnapshot(scenarioId)),
        readDependency(() => facilitiesClient.getRoomSnapshot()),
      ]),
      new Promise((resolve, reject) => {
        timer = setTimeout(() => reject(new AllocationInputError(
          504, 'DEPENDENCY_TIMEOUT', 'Scenario or room data did not arrive within the time limit.',
        )), dependencyTimeoutMs);
      }),
    ]);
    const platform = parsePlatformSnapshot(platformData);
    const facilities = parseFacilitiesSnapshot(facilitiesData);
    if (platform.mode !== facilities.mode) {
      throw new AllocationInputError(422, 'INVALID_SNAPSHOT', 'Scenario and facilities snapshots must use the same input source mode.');
    }
    if (platform.scenarioId !== scenarioId) {
      throw new AllocationInputError(404, 'SCENARIO_NOT_FOUND', 'The snapshot belongs to another scenario.');
    }
    const roomIds = new Set(facilities.rooms.map((room) => room.roomId));
    if (platform.sessions.some((session) => session.roomId !== null && !roomIds.has(session.roomId))) {
      throw new AllocationInputError(422, 'INVALID_SNAPSHOT', 'A session references an unknown room.');
    }
    if (facilities.restrictions.some((restriction) => !roomIds.has(restriction.roomId))) {
      throw new AllocationInputError(422, 'INVALID_SNAPSHOT', 'A restriction references an unknown room.');
    }
    return {
      mode: platform.mode, scenarioId: platform.scenarioId,
      scenarioRevision: platform.scenarioRevision, facilitiesVersion: facilities.facilitiesVersion,
      timezone: platform.timezone, sessions: platform.sessions,
    };
  } finally {
    clearTimeout(timer);
  }
}

async function getFixtureScenarioCatalog() {
  try {
    const scenarios = [];
    for (const name of [...FIXTURE_NAMES].sort()) {
      const fixture = loadFixture(name);
      const request = parseCandidateRequest(fixture.request);
      if (request.scenarioId !== fixture.scenarioId || request.scenarioRevision !== fixture.scenarioRevision) {
        throw new AllocationInputError(422, 'INVALID_SNAPSHOT', 'Fixture request and scenario versions do not match.');
      }
      const details = await getScenarioDetails(request.scenarioId, createFixtureClients({ fixture }));
      if (!details.sessions.some((session) => session.sessionId === request.affectedSessionId)) {
        throw new AllocationInputError(422, 'INVALID_SNAPSHOT', 'A fixture request references an unknown session.');
      }
      scenarios.push({
        scenarioId: details.scenarioId, name: SCENARIO_NAMES[name], affectedSessionId: request.affectedSessionId,
      });
    }
    return { mode: 'fixture', scenarios };
  } catch (error) {
    if (error instanceof AllocationInputError) throw error;
    throw unavailable();
  }
}

async function getScenarioCatalog(clients, { dependencyTimeoutMs = 5000 } = {}) {
  const platformClient = clients?.platformClient;
  if (typeof platformClient?.getScenarioCatalog !== 'function') {
    if (isLiveInputClients(clients)) throw unavailable();
    return getFixtureScenarioCatalog();
  }
  if (!Number.isInteger(dependencyTimeoutMs) || dependencyTimeoutMs < 1) {
    throw new RangeError('dependencyTimeoutMs must be a positive integer.');
  }
  let timer;
  try {
    const raw = await Promise.race([
      readDependency(() => platformClient.getScenarioCatalog()),
      new Promise((resolve, reject) => {
        timer = setTimeout(() => reject(new AllocationInputError(
          504, 'DEPENDENCY_TIMEOUT', 'Scenario data did not arrive within the time limit.',
        )), dependencyTimeoutMs);
      }),
    ]);
    const catalog = parseScenarioCatalog(raw);
    if (isLiveInputClients(clients) && catalog.mode !== 'live') {
      throw new AllocationInputError(422, 'INVALID_SNAPSHOT', 'Live scenario adapters must provide live input provenance.');
    }
    return catalog;
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { getScenarioCatalog, getScenarioDetails };

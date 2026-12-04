const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { performance } = require('node:perf_hooks');
const { FIXTURE_NAMES, loadFixture, createFixtureClients } = require('../src/clients/fixture-clients');
const { generateDirectCandidates } = require('../src/services/generate-direct-candidates');
const { generateRoomSwaps } = require('../src/services/generate-room-swaps');
const { generateMultiStepCandidates } = require('../src/services/generate-multi-step-candidates');

const WARMUPS = 3;
const REPETITIONS = 20;
const limits = { maxCandidates: 50, timeoutMs: 10000 };
const round = (value) => Math.round(value * 1000000) / 1000000;
const percentile = (sorted, fraction) => sorted[Math.ceil(sorted.length * fraction) - 1];

async function benchmarkFixtures() {
  const startedAt = new Date().toISOString();
  const strategies = [
    ['direct', generateDirectCandidates],
    ['single-displacement', generateRoomSwaps],
    ['multi-step', generateMultiStepCandidates],
  ];
  const measurements = [];
  for (const name of [...FIXTURE_NAMES].sort()) {
    const fixture = loadFixture(name);
    const baseline = structuredClone(fixture);
    const input = { ...fixture.request, allowedMoveCount: 2, limits: { ...limits } };
    const originalRequest = structuredClone(input);
    const clients = createFixtureClients({ fixture });
    for (const [strategy, generate] of strategies) {
      const options = strategy === 'multi-step' ? { maxStates: 500 } : {};
      for (let warmup = 0; warmup < WARMUPS; warmup++) await generate(input, clients, options);
      const samplesMs = [];
      const candidateCounts = [];
      let truncatedRuns = 0;
      let searchStats = null;
      let expectedCandidateIds;
      for (let repetition = 0; repetition < REPETITIONS; repetition++) {
        const started = performance.now();
        const response = await generate(input, clients, options);
        samplesMs.push(round(performance.now() - started));
        assert.equal(response.mode, 'fixture');
        assert.equal(response.validationStatus, 'pending');
        assert.ok(response.candidates.every((candidate) => candidate.validationStatus === 'pending'));
        const candidateIds = response.candidates.map((candidate) => candidate.candidateId);
        if (expectedCandidateIds === undefined) expectedCandidateIds = candidateIds;
        else assert.deepEqual(candidateIds, expectedCandidateIds, 'Identical bounded fixture searches must remain reproducible.');
        candidateCounts.push(response.candidates.length);
        truncatedRuns += Number(response.truncated);
        searchStats = response.searchStats ?? null;
      }
      const sorted = [...samplesMs].sort((first, second) => first - second);
      measurements.push({
        fixtureName: name, scenarioId: fixture.scenarioId, strategy,
        scenarioRevision: fixture.scenarioRevision, facilitiesVersion: fixture.facilitiesVersion,
        inputSize: { sessions: fixture.sessions.length, rooms: fixture.rooms.length, restrictions: fixture.restrictions.length },
        samplesMs,
        latency: { minMs: sorted[0], p50Ms: percentile(sorted, 0.5), p95Ms: percentile(sorted, 0.95), maxMs: sorted.at(-1) },
        candidateCounts, runsWithCandidates: candidateCounts.filter((value) => value > 0).length,
        truncatedRuns, candidateIds: expectedCandidateIds, searchStats,
      });
      assert.deepEqual(input, originalRequest);
      assert.deepEqual(fixture, baseline);
    }
  }
  return {
    schemaVersion: 1, startedAt, completedAt: new Date().toISOString(),
    runtime: { node: process.version, v8: process.versions.v8 },
    hardware: {
      platform: os.platform(), osRelease: os.release(), arch: os.arch(),
      cpuModel: os.cpus()[0]?.model ?? 'unknown', logicalCpuCount: os.cpus().length, totalMemoryBytes: os.totalmem(),
    },
    configuration: { warmups: WARMUPS, repetitions: REPETITIONS, allowedMoveCount: 2, limits, multiStepMaxStates: 500 },
    validationCalls: 0,
    limitations: [
      'These are actual local measurements on small fictional fixtures, not production load or large-scale performance results.',
      'All three strategies receive identical requests and snapshots. Their search scopes differ; candidate counts are not scheduling-valid solutions or applied recoveries.',
      'Timing includes fixture-client copies, input preparation and local generation; it excludes initial fixture loading, client construction, HTTP, MongoDB and Platform validation.',
      'Each strategy has three warmups and twenty sequential measurements. Percentiles use nearest rank and depend on this machine and background activity.',
      'The fixed checked-in fixtures provide deterministic inputs; no random or unverified timetable facts are generated.',
    ],
    measurements,
  };
}

async function main() {
  const report = await benchmarkFixtures();
  const directory = path.resolve(__dirname, '../benchmarks');
  fs.mkdirSync(directory, { recursive: true });
  const output = path.join(directory, 'fixture-benchmark.json');
  fs.writeFileSync(output, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  process.stdout.write(`Measured ${report.measurements.length} fixture/strategy cases; report: benchmarks/fixture-benchmark.json\n`);
}

if (require.main === module) {
  main().catch(() => {
    process.stderr.write('Fixture benchmark failed; no successful report was generated.\n');
    process.exitCode = 1;
  });
}

module.exports = { benchmarkFixtures };

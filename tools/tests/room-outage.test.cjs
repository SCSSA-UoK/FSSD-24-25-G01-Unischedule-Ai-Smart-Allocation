const test = require('node:test');
const assert = require('node:assert/strict');
const { createFixture } = require('../room-outage/fixture.cjs');
const { runAllocationCheck } = require('../room-outage/allocation-check.cjs');
const { runOperationsCheck } = require('../room-outage/operations-check.cjs');
const { optionsFor } = require('../room-outage/run.cjs');

test('demo reports cannot overwrite tracked JSON files or paths outside the ignored output directory', () => {
  for (const output of ['package.json', 'docs/report.json', '../outside.json', '.local-run/../package.json', '.local-run/report.txt']) {
    assert.throws(() => optionsFor(['--output', output]), /ignored .local-run/);
  }
  assert.match(optionsFor(['--output', '.local-run/room-outage-report.json']).output, /room-outage-report\.json$/);
  assert.throws(() => optionsFor(['--output']), /requires a value/);
  assert.throws(() => optionsFor(['--require-complete', '--require-complete']), /only once/);
});

test('the room-outage fixture has a dated Monday closure and keeps canonical IDs separate from display labels', () => {
  const fixture = createFixture();
  assert.equal(new Intl.DateTimeFormat('en-GB', { weekday: 'long', timeZone: 'Asia/Colombo' }).format(new Date(fixture.sessions[0].startAt)), 'Monday');
  assert.equal(fixture.roomLabels.A7406, 'A7 406');
  assert.equal(fixture.sessions[0].roomId, 'A7406');
  assert.equal(fixture.sessions[0].registeredStudents, 60);
  assert.equal(fixture.restrictions[0].endAt, '2027-01-11T12:00:00+05:30');
  assert.throws(() => createFixture('unknown'), /Unknown outage/);
});

test('the dated outage exercises actual Allocation adapters twice without source writes or false full-workflow claims', { timeout: 120000 }, async () => {
  const result = await runAllocationCheck();
  assert.equal(result.completeWorkflow, false);
  assert.equal(result.rounds.length, 2);
  assert.match(result.provenance, /synthetic/);
  for (const round of result.rounds) {
    assert.deepEqual(round.affectedSessionIds, ['OUTAGE_TARGET']);
    assert.equal(round.before.direct.moduleCode, 'TEST-CS-301');
    assert.deepEqual(round.after, round.before);
    assert.ok(Object.values(round.checks).every(value => value === 'passed'));
    assert.equal(round.rankedCandidate.cost, 12);
    assert.equal(round.proposal.candidates[0].moves[0].toRoomId, 'A11201');
    const operations = await runOperationsCheck(round);
    assert.equal(operations.completeWorkflow, false);
    assert.ok(operations.checks.every(check => check.status === 'passed'));
    assert.equal(operations.approvalEvidence.applicationCount, 1);
    assert.equal(operations.approvalEvidence.notificationCount, 3);
    assert.equal(operations.rejectionEvidence.applicationCount, 0);
    assert.match(operations.approvalEvidence.explanationSource, /no AI service/);
  }
});

test('authenticated Facilities publication preserves unknowns, closure boundaries and snapshot consistency', { timeout: 90000 }, async () => {
  const { runFacilitiesCheck } = require('../room-outage/facilities-check.cjs');
  const { observed } = await runFacilitiesCheck();
  assert.deepEqual(observed.candidateRoomIds, ['A11201']);
  assert.notEqual(observed.facilitiesVersion, observed.changedVersion);
  assert.equal(observed.databaseConnection, false);
});

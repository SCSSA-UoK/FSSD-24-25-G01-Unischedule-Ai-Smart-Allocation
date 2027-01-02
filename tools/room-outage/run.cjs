const fs = require('node:fs');
const path = require('node:path');
const { runAllocationCheck } = require('./allocation-check.cjs');
const { runFacilitiesCheck } = require('./facilities-check.cjs');
const { runOperationsCheck } = require('./operations-check.cjs');

function optionsFor(args) {
  const options = { facilitiesRef: 'origin/feature/facilities-allocation-api', output: null, requireComplete: false };
  const seen = new Set();
  for (let index = 0; index < args.length; index++) {
    const flag = args[index];
    if (seen.has(flag)) throw Error('Specify each option only once.');
    seen.add(flag);
    if (flag === '--require-complete') options.requireComplete = true;
    else if (['--facilities-ref', '--output'].includes(flag)) {
      const value = args[++index];
      if (!value || value.startsWith('--')) throw Error(`${flag} requires a value.`);
      options[flag === '--facilities-ref' ? 'facilitiesRef' : 'output'] = value;
    } else throw Error('Use --facilities-ref <ref>, --output <repository path>, or --require-complete.');
  }
  if (options.output) {
    const root = path.resolve(__dirname, '../..');
    const destination = path.resolve(root, options.output);
    const relative = path.relative(root, destination);
    if (!relative.startsWith(`.local-run${path.sep}`) || path.isAbsolute(relative) || path.extname(destination) !== '.json') {
      throw Error('Write the synthetic report to a .json path under the ignored .local-run directory.');
    }
    options.output = destination;
  }
  return options;
}

async function runDemo({ facilitiesRef = 'origin/feature/facilities-allocation-api' } = {}) {
  const allocation = await runAllocationCheck({ rounds: 2, ref: facilitiesRef });
  const facilities = await runFacilitiesCheck({ ref: facilitiesRef });
  for (const round of allocation.rounds) {
    if (round.proposal.facilitiesVersion !== facilities.observed.facilitiesVersion) throw Error('Facilities snapshot drift.');
  }
  const operations = [];
  for (const round of allocation.rounds) operations.push(await runOperationsCheck(round));
  return {
    mode: 'explicit synthetic contract demonstration', generatedAt: new Date().toISOString(),
    completeWorkflow: false, realServiceAcceptance: 'blocked',
    allocation, facilities, operations,
    remainingDependencies: [
      { issue: 24, owner: 'Buddhika', status: 'PR #34 tested as source; review/merge and verified publication still required' },
      { issue: 25, owner: 'Nadula', status: 'dated Platform scenario/validation APIs absent' },
      { issue: 27, owner: 'Nadula', status: 'shared Platform login/roles not connected' },
      { issue: 28, owner: 'Bhanuka with Nadula', status: 'real simulation application, fresh revalidation, notification group mapping and persistence verification required' },
      { issue: 29, owner: 'Nadula', status: 'Agent service remains a skeleton; explanation is an explicit manual test double' },
    ],
    safety: { readsPrivateEnvironment: false, databaseConnections: false, officialTimetableWrites: false,
      source: 'Owned synthetic records only; assertions do not substitute for real-service acceptance.' },
  };
}

async function main() {
  const options = optionsFor(process.argv.slice(2));
  const report = await runDemo(options);
  if (options.output) {
    fs.mkdirSync(path.dirname(options.output), { recursive: true });
    fs.writeFileSync(options.output, `${JSON.stringify(report, null, 2)}\n`);
  }
  console.log('PASS: two clean Allocation and Operations contract rounds; actual selected-ref Facilities source compatibility.');
  console.log(`Facilities source: ${report.facilities.provenance.commit}`);
  console.log('BLOCKED: complete real-service workflow needs #24/#25/#27/#28/#29. AI and Platform application used explicit test doubles.');
  if (options.output) console.log(`Synthetic evidence: ${path.relative(path.resolve(__dirname, '../..'), options.output)}`);
  if (options.requireComplete && !report.completeWorkflow) process.exitCode = 2;
}

if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1; });
module.exports = { optionsFor, runDemo };

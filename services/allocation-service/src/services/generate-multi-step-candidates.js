const { randomUUID } = require('node:crypto');
const { prepareCandidateInput } = require('./prepare-candidate-input');
const { searchMultiStepCandidates } = require('../algorithms/bounded-multi-step');

async function generateMultiStepCandidates(rawRequest, clients, {
  clock, dependencyTimeoutMs = 5000, maxStates = 500,
} = {}) {
  const input = await prepareCandidateInput(rawRequest, clients, dependencyTimeoutMs);
  return {
    runId: `run-${randomUUID()}`, mode: input.mode, scope: 'bounded-multi-step', validationStatus: 'pending',
    scenarioId: input.snapshot.scenarioId, scenarioRevision: input.snapshot.scenarioRevision,
    facilitiesVersion: input.snapshot.facilitiesVersion,
    ...searchMultiStepCandidates(input, { clock, maxStates }),
  };
}

module.exports = { generateMultiStepCandidates };

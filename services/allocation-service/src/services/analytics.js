const { z } = require('zod');
const { AllocationInputError } = require('../validation/allocation-input');
const { storageUnavailable } = require('../models/mongo-run-store');

const MAX_RUNS = 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const OPERATIONS = ['direct', 'single-displacement', 'multi-step', 'score', 'validate'];
const SEARCH_OPERATIONS = new Set(OPERATIONS.slice(0, 3));
const QuerySchema = z.object({
  from: z.iso.datetime({ offset: true }).optional(),
  to: z.iso.datetime({ offset: true }).optional(),
}).strict();

function parseAnalyticsWindow(rawQuery, now = () => new Date()) {
  const parsed = QuerySchema.safeParse(rawQuery);
  if (!parsed.success || (parsed.data.from === undefined) !== (parsed.data.to === undefined)) {
    throw new AllocationInputError(422, 'INVALID_INPUT', 'Use both from and to as ISO timestamps with offsets, or omit both.');
  }
  const to = parsed.data.to === undefined ? new Date(now()) : new Date(parsed.data.to);
  const from = parsed.data.from === undefined ? new Date(to.getTime() - 7 * DAY_MS) : new Date(parsed.data.from);
  if (!Number.isFinite(to.getTime()) || !Number.isFinite(from.getTime())
      || to <= from || to.getTime() - from.getTime() > 31 * DAY_MS) {
    throw new AllocationInputError(422, 'INVALID_INPUT', 'The analytics range must increase and cannot exceed 31 days.');
  }
  return { from: from.toISOString(), to: to.toISOString() };
}

const count = (value) => Number.isSafeInteger(value) && value >= 0;
const record = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

function platformAssessmentRun(item) {
  return item.mode === 'live' && item.operation === 'validate'
    && item.response?.validationSource === 'platform';
}

function authoritativeAssessment(item, candidate) {
  return platformAssessmentRun(item) && candidate?.validationStatus === 'valid'
    && candidate.validationEvidence?.source === 'platform'
    && candidate.validationEvidence.reportedStatus === 'valid';
}

function authoritativeCount(item) {
  const candidates = item.response?.rankedCandidates;
  return Array.isArray(candidates) ? candidates.filter((candidate) => authoritativeAssessment(item, candidate)).length : 0;
}

function validSummary(value, window) {
  return record(value) && value.schemaVersion === 1 && value.historical === true
    && OPERATIONS.includes(value.operation) && ['completed', 'truncated', 'error'].includes(value.status)
    && (value.mode === 'fixture' || value.mode === 'live' || value.mode === null)
    && count(value.candidateCount) && value.candidateCount <= 50
    && count(value.validatedCount) && value.validatedCount <= value.candidateCount
    && (!platformAssessmentRun(value) || (Array.isArray(value.response.rankedCandidates)
      && value.response.rankedCandidates.length === value.candidateCount))
    // Only recorded Platform assessments of live inputs can contribute valid counts.
    && value.validatedCount === authoritativeCount(value)
    && (value.status !== 'error' || value.candidateCount === 0)
    && typeof value.createdAt === 'string' && Number.isFinite(Date.parse(value.createdAt))
    && Date.parse(value.createdAt) >= Date.parse(window.from)
    && Date.parse(value.createdAt) < Date.parse(window.to);
}

function percentile(sorted, fraction) {
  return sorted.length ? sorted[Math.ceil(sorted.length * fraction) - 1] : null;
}

function summarizeRuns(records, window) {
  const result = {
    source: 'allocation-run-history', historical: true, window, maxRuns: MAX_RUNS,
    truncated: records.length > MAX_RUNS,
    totals: {
      runs: 0, completed: 0, truncated: 0, errors: 0, fixtureRuns: 0, liveRuns: 0, unknownModeRuns: 0,
      candidateOccurrences: 0, validatedCandidateOccurrences: 0,
    },
    operations: Object.fromEntries(OPERATIONS.map((operation) => [operation, 0])),
    searchOutcomes: {
      completeWithCandidates: 0, completeWithoutCandidates: 0,
      truncatedWithCandidates: 0, truncatedWithoutCandidates: 0, errors: 0,
    },
    candidateStatuses: { pending: 0, invalid: 0, stale: 0, valid: 0, unclassified: 0 },
    latency: { sampleCount: 0, p50Ms: null, p95Ms: null, maxMs: null },
    excluded: { invalidRecords: 0, missingLatency: 0 },
    limitations: [
      'Counts cover stored final runs only; disabled storage, rejected inputs and crashes before insertion leave no run record.',
      'At most the newest 1000 records in the half-open [from, to) creation-time window are summarized; truncated output is not the complete window.',
      'Candidate counts are occurrences across runs, not distinct plans or applied recoveries. Score and validation batches are excluded from search outcomes.',
      'Fixture proposals remain pending. Fixture records cannot provide authoritative valid candidates or applied timetable outcomes.',
      'Live validation counts describe recorded Platform assessments at the run time; historical lookup does not renew evidence or authorize application.',
      'Latency uses recorded operation time, excludes MongoDB insertion time, and uses nearest-rank percentiles; missing timings are excluded.',
      'Run records do not establish room utilization, university-wide availability or live Platform integration.',
    ],
  };
  const timings = [];
  for (const item of records.slice(0, MAX_RUNS)) {
    if (!validSummary(item, window)) {
      result.excluded.invalidRecords++;
      continue;
    }
    const totals = result.totals;
    totals.runs++;
    totals[item.status === 'error' ? 'errors' : item.status]++;
    totals[item.mode === 'fixture' ? 'fixtureRuns' : item.mode === 'live' ? 'liveRuns' : 'unknownModeRuns']++;
    totals.candidateOccurrences += item.candidateCount;
    totals.validatedCandidateOccurrences += item.validatedCount;
    result.operations[item.operation]++;
    if (SEARCH_OPERATIONS.has(item.operation)) {
      const key = item.status === 'error' ? 'errors'
        : `${item.status === 'truncated' ? 'truncated' : 'complete'}${item.candidateCount ? 'With' : 'Without'}Candidates`;
      result.searchOutcomes[key]++;
    }
    const candidates = item.response?.candidates ?? item.response?.rankedCandidates;
    for (let index = 0; index < item.candidateCount; index++) {
      const candidate = Array.isArray(candidates) ? candidates[index] : undefined;
      const status = candidate?.validationStatus;
      const classified = authoritativeAssessment(item, candidate) ? 'valid'
        : ['pending', 'invalid', 'stale'].includes(status) ? status : 'unclassified';
      result.candidateStatuses[classified]++;
    }
    if (typeof item.elapsedMs === 'number' && Number.isFinite(item.elapsedMs) && item.elapsedMs >= 0) {
      timings.push(item.elapsedMs);
    } else {
      result.excluded.missingLatency++;
    }
  }
  timings.sort((first, second) => first - second);
  result.latency = {
    sampleCount: timings.length, p50Ms: percentile(timings, 0.5),
    p95Ms: percentile(timings, 0.95), maxMs: timings.length ? timings[timings.length - 1] : null,
  };
  return result;
}

async function getAnalytics(rawQuery, runStore, { now } = {}) {
  const window = parseAnalyticsWindow(rawQuery, now);
  if (!runStore || typeof runStore.listSummaries !== 'function') throw storageUnavailable();
  let records;
  try {
    records = await runStore.listSummaries({ ...window, limit: MAX_RUNS + 1 });
    if (!Array.isArray(records)) throw storageUnavailable();
  } catch {
    throw storageUnavailable();
  }
  return summarizeRuns(records, window);
}

module.exports = { MAX_RUNS, parseAnalyticsWindow, summarizeRuns, getAnalytics };

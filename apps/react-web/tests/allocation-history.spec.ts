import { expect, test } from '@playwright/test';

// These are explicit historical-response fixtures, not claims about a live database.
const RUN_A = 'run-11111111-1111-4111-8111-111111111111';
const RUN_B = 'run-22222222-2222-4222-8222-222222222222';
const CANDIDATE_ID = 'candidate-0123456789abcdef01234567';
const endpoint = '**/allocation/api/results/*';

function candidate() {
  return {
    candidateId: CANDIDATE_ID, validationStatus: 'pending', displacedExistingSessions: 0,
    moves: [{
      sessionId: 'S007', fromRoomId: null, toRoomId: 'HALL_A',
      startAt: '2026-11-16T09:00:00+05:30', endAt: '2026-11-16T11:00:00+05:30',
    }],
    reasons: ['The proposed room passed local checks at run time.'],
  };
}

function directRecord(runId = RUN_A) {
  return {
    schemaVersion: 1, runId, operation: 'direct', status: 'completed', historical: true,
    createdAt: '2026-12-03T04:00:00.000Z', completedAt: '2026-12-03T04:00:00.010Z', elapsedMs: 2.5,
    scenarioId: 'scenario-direct-001', scenarioRevision: 3, facilitiesVersion: 'fixture-v1', mode: 'fixture',
    scoringVersion: null, limits: { maxCandidates: 10, timeoutMs: 2000 },
    request: { internal_config: 'PRIVATE_REQUEST_MUST_NOT_BE_RENDERED' },
    candidateCount: 1, validatedCount: 0,
    response: {
      runId, mode: 'fixture', scope: 'direct-only', validationStatus: 'pending',
      scenarioId: 'scenario-direct-001', scenarioRevision: 3, facilitiesVersion: 'fixture-v1',
      truncated: false, candidates: [candidate()], reasons: ['Only direct room changes were searched.'],
      internal_config: 'PRIVATE_RESPONSE_MUST_NOT_BE_RENDERED',
    },
    error: null,
  };
}

function scoredCandidate() {
  return {
    ...candidate(), kind: 'direct', rank: 1, cost: 2,
    costBreakdown: {
      displacedExistingSessions: 0, timeChangedSessions: 0, buildingChangedSessions: 0, totalUnusedSeats: 20,
      weightedCosts: { displacedExistingSessions: 0, timeChangedSessions: 0, buildingChangedSessions: 0, totalUnusedSeats: 2 },
    },
  };
}

function scoreRecord() {
  const original = directRecord();
  return {
    ...original, operation: 'score', scoringVersion: 'allocation-cost-v1', limits: null,
    response: {
      runId: RUN_A, mode: 'fixture', scope: 'submitted-candidates', validationStatus: 'pending',
      scenarioId: original.scenarioId, scenarioRevision: 3, facilitiesVersion: 'fixture-v1',
      rankedCandidates: [scoredCandidate()], reasons: ['Only the submitted candidates were compared.'],
    },
  };
}

test('saved direct history displays readable metadata and moves without raw request or response fields', async ({ page }, testInfo) => {
  const record = directRecord();
  const requests: string[] = [];
  await page.route(endpoint, (route) => {
    requests.push(route.request().method());
    return route.fulfill({ status: 200, json: record });
  });
  await page.goto(`/allocation/results/${RUN_A}`);
  const saved = page.getByRole('region', { name: 'Saved run', exact: true });
  await expect(saved.getByTestId('saved-run-identity')).toHaveText(RUN_A);
  await expect(saved.getByRole('heading', { name: 'Direct search', exact: true })).toBeVisible();
  await expect(saved.getByText('Fixture', { exact: true })).toBeVisible();
  await expect(saved.getByText('2.5 ms', { exact: true })).toBeVisible();
  await expect(saved.getByText('10 candidates · 2000 ms', { exact: true })).toBeVisible();
  await expect(saved.locator('time[datetime="2026-12-03T04:00:00.000Z"]')).toContainText('09:30:00');
  await expect(saved.getByRole('cell', { name: 'S007', exact: true })).toBeVisible();
  await expect(saved.getByRole('cell', { name: 'Unassigned', exact: true })).toBeVisible();
  await expect(saved.getByRole('cell', { name: 'HALL_A', exact: true })).toBeVisible();
  await expect(page.getByText('PRIVATE_REQUEST_MUST_NOT_BE_RENDERED')).toHaveCount(0);
  await expect(page.getByText('PRIVATE_RESPONSE_MUST_NOT_BE_RENDERED')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /apply|edit|validate/i })).toHaveCount(0);
  expect(requests).toEqual(['GET']);
  expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)).toBe(false);
  await page.screenshot({ path: testInfo.outputPath('allocation-saved-run.png'), fullPage: true });
});

test('base lookup and malformed run IDs never request history before a valid ID is submitted', async ({ page }) => {
  let reads = 0;
  await page.route(endpoint, (route) => { reads++; return route.fulfill({ status: 200, json: directRecord() }); });
  await page.goto('/allocation/results/not-a-run-id');
  await expect(page.getByRole('alert')).toContainText('full UUID');
  expect(reads).toBe(0);
  await page.goto('/allocation/results');
  await expect(page.getByRole('heading', { name: 'Choose a saved run' })).toBeVisible();
  await page.getByLabel('Run ID', { exact: true }).fill('../private');
  await page.getByRole('button', { name: 'Open saved run', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('full UUID');
  expect(reads).toBe(0);
  await page.getByLabel('Run ID', { exact: true }).fill(RUN_A);
  await page.getByRole('button', { name: 'Open saved run', exact: true }).click();
  await expect(page.getByTestId('saved-run-identity')).toHaveText(RUN_A);
  expect(reads).toBe(1);
});

test('ranked history shows saved costs and component explanations', async ({ page }) => {
  await page.route(endpoint, (route) => route.fulfill({ status: 200, json: scoreRecord() }));
  await page.goto(`/allocation/results/${RUN_A}`);
  await expect(page.getByRole('heading', { name: 'Candidate scoring', exact: true })).toBeVisible();
  await expect(page.getByText('0 other session(s) moved · Recorded cost 2', { exact: true })).toBeVisible();
  await expect(page.getByText('allocation-cost-v1', { exact: true })).toBeVisible();
  await page.getByText('Recorded cost components', { exact: true }).click();
  await expect(page.getByText('20 · contribution 2', { exact: true })).toBeVisible();
  await expect(page.getByText('Not recorded for this operation', { exact: true })).toBeVisible();
});

test('completed empty and truncated searches preserve their different historical outcomes', async ({ page }) => {
  const original = directRecord();
  let truncated = false;
  await page.route(endpoint, (route) => route.fulfill({ status: 200, json: {
    ...original, status: truncated ? 'truncated' : 'completed', candidateCount: 0,
    response: { ...original.response, candidates: [], truncated },
  } }));
  await page.goto(`/allocation/results/${RUN_A}`);
  await expect(page.getByText('No candidates were recorded.', { exact: false })).toBeVisible();
  await expect(page.getByText('The recorded search was incomplete.', { exact: true })).toHaveCount(0);
  truncated = true;
  await page.getByRole('button', { name: 'Refresh saved run', exact: true }).click();
  await expect(page.getByText('The recorded search was incomplete.', { exact: true })).toBeVisible();
  await expect(page.getByText('Search limited', { exact: true })).toBeVisible();
});

test('recorded failures are readable historical outcomes rather than a failed history lookup', async ({ page }) => {
  const original = directRecord();
  await page.route(endpoint, (route) => route.fulfill({ status: 200, json: {
    ...original, operation: 'validate', status: 'error', mode: null, limits: null,
    candidateCount: 0, validatedCount: 0, response: null,
    error: { status: 503, code: 'PLATFORM_VALIDATION_UNAVAILABLE', message: 'Platform validation was unavailable for this run.', traceId: 'trace-recorded-001' },
  } }));
  await page.goto(`/allocation/results/${RUN_A}`);
  const failure = page.getByRole('region', { name: 'Recorded error', exact: true });
  await expect(failure).toContainText('PLATFORM_VALIDATION_UNAVAILABLE');
  await expect(failure).toContainText('Platform validation was unavailable for this run.');
  await expect(failure).toContainText('trace-recorded-001');
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Stored candidates', exact: true })).toHaveCount(0);
});

test('missing runs and unavailable storage show controlled errors and support retry', async ({ page }) => {
  let failure: number | null = 404;
  await page.route(endpoint, (route) => route.fulfill(failure === null ? { status: 200, json: directRecord() } : {
    status: failure, json: {
      code: failure === 404 ? 'RUN_NOT_FOUND' : 'RUN_STORAGE_UNAVAILABLE',
      message: 'PRIVATE_UPSTREAM_DETAILS', traceId: 'trace-history-001',
    },
  }));
  await page.goto(`/allocation/results/${RUN_A}`);
  await expect(page.getByRole('alert')).toContainText('The saved run was not found.');
  await expect(page.getByRole('alert')).toContainText('trace-history-001');
  failure = 503;
  await page.getByRole('button', { name: 'Retry saved run', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Saved-run storage is unavailable.');
  await expect(page.getByText('PRIVATE_UPSTREAM_DETAILS', { exact: true })).toHaveCount(0);
  failure = null;
  await page.getByRole('button', { name: 'Retry saved run', exact: true }).click();
  await expect(page.getByTestId('saved-run-identity')).toHaveText(RUN_A);
});

test('invalid stored payloads fail closed without rendering partial candidates', async ({ page }) => {
  const original = directRecord();
  const invalid = [
    { ...original, runId: RUN_B },
    { ...original, historical: false },
    { ...original, createdAt: '2026-02-30T04:00:00Z' },
    { ...original, candidateCount: -1 },
    { ...original, response: { ...original.response, candidates: [{ ...candidate(), moves: null }] } },
  ];
  let current = invalid[0];
  await page.route(endpoint, (route) => route.fulfill({ status: 200, json: current }));
  await page.goto(`/allocation/results/${RUN_A}`);
  for (const value of invalid) {
    current = value;
    await page.getByRole('button', { name: 'Refresh saved run', exact: true }).click();
    await expect(page.getByRole('alert')).toContainText('unexpected response');
    await expect(page.getByTestId('saved-run-identity')).toHaveCount(0);
    await expect(page.getByRole('cell', { name: 'HALL_A', exact: true })).toHaveCount(0);
  }
});

test('historical valid evidence remains a past assessment without current availability or approval claims', async ({ page }) => {
  const original = scoreRecord();
  const assessed = {
    ...scoredCandidate(), validationStatus: 'valid',
    validationEvidence: {
      source: 'platform', reportedStatus: 'valid', validationReference: 'validation-history-001',
      validatedAt: '2026-12-03T09:30:00+05:30', scenarioRevision: 3, facilitiesVersion: 'fixture-v1', conflicts: [],
    },
  };
  await page.route(endpoint, (route) => route.fulfill({ status: 200, json: {
    ...original, operation: 'validate', mode: 'live', validatedCount: 1,
    response: { ...original.response, mode: 'live', scope: 'platform-validation', validationStatus: 'valid',
      validationSource: 'platform', rankedCandidates: [assessed], validatedCandidates: [assessed] },
  } }));
  await page.goto(`/allocation/results/${RUN_A}`);
  await expect(page.getByText('Valid at run time', { exact: true })).toBeVisible();
  await expect(page.getByText('Live service', { exact: true })).toBeVisible();
  await expect(page.getByText('This is a saved record.', { exact: false })).toContainText('does not check current room availability');
  await page.getByText('Recorded validation evidence', { exact: true }).click();
  await expect(page.getByText('validation-history-001', { exact: true })).toBeVisible();
  await expect(page.getByText('This assessment describes the saved run.', { exact: false })).toContainText('does not revalidate');
  await expect(page.getByRole('button', { name: /apply|approve|validate|edit/i })).toHaveCount(0);
});

test('a delayed refresh cannot replace a different run selected through the lookup form', async ({ page }) => {
  let readsOfA = 0;
  let releaseOld = () => {};
  let oldFinished = () => {};
  const gate = new Promise<void>((resolve) => { releaseOld = resolve; });
  const finished = new Promise<void>((resolve) => { oldFinished = resolve; });
  await page.route(endpoint, async (route) => {
    if (route.request().url().endsWith(RUN_A)) {
      readsOfA++;
      if (readsOfA > 1) {
        await gate;
        await route.fulfill({ status: 200, json: directRecord() }).catch(() => {});
        oldFinished();
        return;
      }
      await route.fulfill({ status: 200, json: directRecord() });
      return;
    }
    await route.fulfill({ status: 200, json: directRecord(RUN_B) });
  });
  await page.goto(`/allocation/results/${RUN_A}`);
  await expect(page.getByTestId('saved-run-identity')).toHaveText(RUN_A);
  await page.getByRole('button', { name: 'Refresh saved run', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('Loading saved run');
  await page.getByLabel('Run ID', { exact: true }).fill(RUN_B);
  await page.getByRole('button', { name: 'Open saved run', exact: true }).click();
  await expect(page.getByTestId('saved-run-identity')).toHaveText(RUN_B);
  releaseOld();
  await finished;
  await expect(page.getByTestId('saved-run-identity')).toHaveText(RUN_B);
});

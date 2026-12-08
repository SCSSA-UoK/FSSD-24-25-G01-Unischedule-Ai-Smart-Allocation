import { expect, test } from '@playwright/test';

// Explicit response fixtures exercise rendering; production analytics never has a fixture fallback.
function metrics(runs = 3) {
  return {
    source: 'allocation-run-history', historical: true,
    window: { from: '2026-12-01T00:00:00.000Z', to: '2026-12-04T00:00:00.000Z' },
    maxRuns: 1000, truncated: false,
    totals: { runs, completed: runs, truncated: 0, errors: 0, fixtureRuns: runs, unknownModeRuns: 0, candidateOccurrences: runs, validatedCandidateOccurrences: 0 },
    operations: { direct: runs, 'single-displacement': 0, 'multi-step': 0, score: 0, validate: 0 },
    searchOutcomes: { completeWithCandidates: runs, completeWithoutCandidates: 0, truncatedWithCandidates: 0, truncatedWithoutCandidates: 0, errors: 0 },
    candidateStatuses: { pending: runs, invalid: 0, stale: 0, valid: 0, unclassified: 0 },
    latency: { sampleCount: runs, p50Ms: runs ? 2 : null, p95Ms: runs ? 4.5 : null, maxMs: runs ? 4.5 : null },
    excluded: { invalidRecords: 0, missingLatency: 0 },
    limitations: ['Candidate occurrences are not unique plans or applied recoveries.', 'Fixture records cannot establish authoritative validity.'],
  };
}

test('analytics without storage shows the actual unavailable response and no invented measurements', async ({ page }) => {
  await page.goto('/allocation/analytics');
  await expect(page.getByRole('main').getByRole('alert')).toContainText('Stored analytics unavailable');
  await expect(page.getByTestId('analytics-run-count')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Refresh analytics' })).toBeEnabled();
});

test('analytics renders explicitly supplied run measurements, latency and provenance at both widths', async ({ page }, testInfo) => {
  await page.route('**/allocation/api/analytics?*', (route) => route.fulfill({ status: 200, json: metrics() }));
  await page.goto('/allocation/analytics');
  await expect(page.getByTestId('analytics-run-count')).toHaveText('3');
  await expect(page.getByRole('heading', { name: 'Runs by operation' })).toBeVisible();
  await expect(page.getByText('4.5 ms', { exact: true })).toHaveCount(2);
  await expect(page.getByText('Fixture records cannot establish authoritative validity.', { exact: true })).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
  expect(overflow).toBe(false);
  await page.screenshot({ path: testInfo.outputPath('allocation-analytics.png'), fullPage: true });
});

test('empty history uses an empty state and null latency instead of fabricated zero milliseconds', async ({ page }) => {
  await page.route('**/allocation/api/analytics?*', (route) => route.fulfill({ status: 200, json: metrics(0) }));
  await page.goto('/allocation/analytics');
  await expect(page.getByRole('heading', { name: 'No stored runs in this period' })).toBeVisible();
  await expect(page.getByTestId('analytics-run-count')).toHaveText('0');
  await expect(page.getByText('0 ms', { exact: true })).toHaveCount(0);
});

test('limited samples and invalid date windows remain explicit', async ({ page }) => {
  let reads = 0;
  await page.route('**/allocation/api/analytics?*', (route) => {
    reads++;
    return route.fulfill({ status: 200, json: { ...metrics(1000), truncated: true } });
  });
  await page.goto('/allocation/analytics');
  await expect(page.getByText('History sample is limited', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Update period' })).toBeEnabled();
  const before = reads;
  await page.getByLabel('From date (UTC)', { exact: true }).fill('2026-01-01');
  await page.getByLabel('Through date (UTC)', { exact: true }).fill('2026-12-31');
  await page.getByRole('button', { name: 'Update period' }).click();
  await expect(page.getByRole('main').getByRole('alert')).toContainText('no more than 31');
  expect(reads).toBe(before);
});

test('malformed analytics cannot be rendered as successful history', async ({ page }) => {
  await page.route('**/allocation/api/analytics?*', (route) => route.fulfill({ status: 200, json: { ...metrics(), totals: { runs: -5 } } }));
  await page.goto('/allocation/analytics');
  await expect(page.getByRole('main').getByRole('alert')).toContainText('unexpected response');
  await expect(page.getByTestId('analytics-run-count')).toHaveCount(0);
});

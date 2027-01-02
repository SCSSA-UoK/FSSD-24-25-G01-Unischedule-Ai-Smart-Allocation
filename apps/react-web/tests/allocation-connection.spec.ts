import { expect, test } from '@playwright/test';

const imported = (page: import('@playwright/test').Page) => page.getByRole('region', { name: 'Imported Platform records', exact: true });
const results = (page: import('@playwright/test').Page) => page.getByRole('region', { name: 'Search results', exact: true });

test('the screenshot errors explain the two connections and recover without invented data', async ({ page }) => {
  let backendDown = true;
  let posts = 0;
  page.on('request', request => { if (request.method() === 'POST') posts++; });
  await page.route('**/allocation/api/reference-sessions', route => route.fulfill({ status: 404, json: {
    code: 'NOT_FOUND', message: 'Allocation route was not found.', traceId: 'reference-screenshot-test',
  } }));
  await page.route('**/allocation/api/scenarios', route => backendDown
    ? route.fulfill({ status: 502, json: { code: 'ALLOCATION_UNAVAILABLE', message: 'The allocation service is unavailable. Please try again shortly.', traceId: 'catalog-screenshot-test' } })
    : route.continue());
  await page.goto('/allocation');
  await expect(page.locator('main > section').first().getByText('Connection unavailable', { exact: true })).toBeVisible();
  await expect(page.getByText('Data source pending', { exact: true })).toHaveCount(0);
  await expect(results(page).getByRole('heading', { name: 'Search unavailable', exact: true })).toBeVisible();
  await expect(results(page).getByText('Ready when you are', { exact: true })).toHaveCount(0);
  for (const label of ['Scenario', 'Affected session', 'Search type']) await expect(page.getByLabel(label, { exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Find rooms', exact: true })).toBeDisabled();
  await imported(page).locator('summary').filter({ hasText: 'Connection help' }).click();
  await expect(imported(page)).toContainText('different versions');
  await expect(imported(page)).toContainText('Ctrl+C');
  await expect(imported(page)).toContainText('npm.cmd run dev:allocation -- --demo');
  await expect(imported(page)).toContainText('npm.cmd run check:allocation');
  expect(posts).toBe(0);

  backendDown = false;
  await page.getByRole('button', { name: 'Retry loading scenarios', exact: true }).click();
  await expect(page.getByLabel('Affected session', { exact: true })).toHaveValue('S007');
  await expect(page.getByRole('button', { name: 'Find rooms', exact: true })).toBeEnabled();
  await expect(page.getByText('Fixture data', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Find rooms', exact: true }).click();
  await expect(results(page).getByRole('cell', { name: 'HALL_A', exact: true }).first()).toBeVisible();
  await expect(imported(page).getByText('Allocation route was not found.', { exact: true })).toBeVisible();
});

test('a failed catalogue reload clears previously loaded options and cannot reuse old requirements', async ({ page }) => {
  let failed = false;
  let mismatch = true;
  await page.route('**/allocation/api/scenarios', async route => {
    if (failed) return route.fulfill({ status: 502, json: { code: 'ALLOCATION_UNAVAILABLE', message: 'Reload test: backend stopped.' } });
    const response = await route.fetch();
    const body = await response.json();
    const mode = mismatch ? 'live' : body.mode;
    return route.fulfill({ response, headers: { ...response.headers(), 'x-allocation-data-source': mode,
      'x-allocation-demo-explicit': String(mode === 'fixture') }, json: { ...body, mode } });
  });
  await page.goto('/allocation');
  await expect(page.getByRole('alert')).toContainText('data source changed');
  failed = true;
  await page.getByRole('button', { name: 'Reload scenario', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Reload test: backend stopped.');
  await expect(page.getByLabel('Scenario', { exact: true }).locator('option')).toHaveCount(1);
  await expect(page.getByLabel('Affected session', { exact: true })).toBeDisabled();
  await expect(results(page).getByRole('heading', { name: 'Search unavailable', exact: true })).toBeVisible();
  failed = false; mismatch = false;
  await page.getByRole('button', { name: 'Retry loading scenarios', exact: true }).click();
  await expect(page.getByLabel('Affected session', { exact: true })).toHaveValue('S007');
  await expect(page.getByRole('button', { name: 'Find rooms', exact: true })).toBeEnabled();
});

test('unavailable optional Platform data does not block the working demonstration search', async ({ page }) => {
  await page.route('**/allocation/api/reference-sessions', route => route.fulfill({ status: 503, json: {
    code: 'PLATFORM_REFERENCE_UNAVAILABLE', message: 'Platform reference data is unavailable.',
  } }));
  await page.goto('/allocation');
  await expect(imported(page)).toContainText('Allocation is reachable, but the Platform reference source is unavailable.');
  await imported(page).locator('summary').filter({ hasText: 'Connection help' }).click();
  await expect(imported(page)).toContainText('mvn.cmd spring-boot:run');
  await expect(page.getByRole('button', { name: 'Find rooms', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Find rooms', exact: true }).click();
  await expect(results(page).locator('article')).toHaveCount(1);
});

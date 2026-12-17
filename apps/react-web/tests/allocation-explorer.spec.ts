import { fileURLToPath } from "node:url";
import { expect, test, type Page } from '@playwright/test';
import fs from 'node:fs';
import http, { type ClientRequest } from 'node:http';
import path from 'node:path';
import type { SearchResponse } from '../src/pages/Allocation/_lib/types';

const directPath = '/allocation/api/candidates';
const swapPath = '/allocation/api/room-swaps';
const searchResults = (page: Page) => page.getByRole('region', { name: 'Search results' });

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  return { promise, resolve };
}

async function openExplorer(page: Page) {
  await page.goto('/allocation');
  await expect(page.getByLabel('Scenario', { exact: true })).toBeEnabled();
  await expect(page.getByLabel('Affected session', { exact: true })).toHaveValue('S007');
  await expect(page.getByRole('button', { name: 'Find rooms', exact: true })).toBeEnabled();
}

async function selectScenario(page: Page, scenarioId: string, sessionId = 'S007') {
  const scenario = page.getByLabel('Scenario', { exact: true });
  if (await scenario.inputValue() !== scenarioId) {
    const loaded = page.waitForResponse((response) => (
      new URL(response.url()).pathname === `/allocation/api/scenarios/${scenarioId}`
      && response.request().method() === 'GET'
    ));
    await scenario.selectOption(scenarioId);
    expect((await loaded).status()).toBe(200);
  }
  await expect(page.getByLabel('Affected session', { exact: true })).toHaveValue(sessionId);
  await expect(page.getByRole('button', { name: 'Find rooms', exact: true })).toBeEnabled();
}

async function submitSearch(page: Page, path = directPath) {
  const received = page.waitForResponse((response) => (
    new URL(response.url()).pathname === path && response.request().method() === 'POST'
  ));
  await page.getByRole('button', { name: 'Find rooms', exact: true }).click();
  const response = await received;
  expect(response.status()).toBe(200);
  const body = await response.json() as SearchResponse;
  await expect(searchResults(page)).toBeVisible();
  await expect(searchResults(page).locator('article')).toHaveCount(body.candidates.length);
  return { response, body };
}

test('the explorer reads fixture requirements and submits a real direct search through the proxy', async ({ page }) => {
  await openExplorer(page);
  await expect(page.getByLabel('Scenario', { exact: true })).toHaveValue('scenario-direct-001');
  const requirements = page.getByRole('region', { name: 'Session requirements' });
  await expect(requirements.getByText('60', { exact: true })).toBeVisible();
  await expect(requirements.getByText('students', { exact: true })).toBeVisible();
  await expect(page.getByRole('spinbutton', { name: /students/i })).toHaveCount(0);
  const { response, body } = await submitSearch(page);
  expect(response.request().postDataJSON()).toEqual({
    scenarioId: 'scenario-direct-001', scenarioRevision: body.scenarioRevision, affectedSessionId: 'S007',
    allowedMoveCount: 0, limits: { maxCandidates: 10, timeoutMs: 2000 },
  });
  expect(body.mode).toBe('fixture');
  expect(body.validationStatus).toBe('pending');
  expect(body.candidates[0].moves[0].toRoomId).toBe('HALL_A');
  const candidate = searchResults(page).locator('article').first();
  await expect(candidate.getByRole('heading', { name: 'Direct room', exact: true })).toBeVisible();
  await expect(candidate.getByText('HALL_A', { exact: true }).first()).toBeVisible();
  await expect(candidate.getByText('S007', { exact: true }).first()).toBeVisible();
});

test('an empty live scenario catalogue explains why room search is unavailable', async ({ page }) => {
  await page.route('**/allocation/api/scenarios', route => route.fulfill({ json: { mode: 'live', scenarios: [] } }));
  await page.goto('/allocation');
  await expect(page.getByText(/No allocation scenarios are available from the configured source/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Find rooms', exact: true })).toBeDisabled();
  await expect(page.getByLabel('Affected session', { exact: true })).toBeDisabled();
});

test('a real relocation search displays both moves and the original room checks', async ({ page }) => {
  await openExplorer(page);
  await selectScenario(page, 'scenario-relocation-001');
  await page.getByLabel('Search type', { exact: true }).selectOption({ label: 'One lecture relocation or swap' });
  await expect(page.getByLabel('Other lectures allowed', { exact: true })).toHaveValue('1');
  const { body } = await submitSearch(page, swapPath);
  expect(body.candidates).toHaveLength(1);
  expect(body.candidates[0].moves).toHaveLength(2);
  const candidate = searchResults(page).locator('article').first();
  await expect(candidate.getByRole('heading', { name: 'Relocation', exact: true })).toBeVisible();
  for (const id of ['S001', 'S007', 'ROOM_C', 'HALL_A']) {
    await expect(candidate.getByText(id, { exact: true }).first()).toBeVisible();
  }
  await searchResults(page).locator('summary').filter({ hasText: 'Room checks before proposed moves' }).click();
  await expect(searchResults(page).getByText('Room has overlapping session bookings.', { exact: true }).first()).toBeVisible();
});

test('equipment and closure fixtures show real backup-lab and empty-search outcomes', async ({ page }) => {
  await openExplorer(page);
  await selectScenario(page, 'scenario-equipment-001', 'S002');
  const equipment = await submitSearch(page);
  expect(equipment.body.candidates[0].moves[0].toRoomId).toBe('LAB_BACKUP');
  await expect(searchResults(page).locator('article').first().getByText('LAB_BACKUP', { exact: true }).first()).toBeVisible();

  await selectScenario(page, 'scenario-no-solution-001');
  const empty = await submitSearch(page);
  expect(empty.body.truncated).toBe(false);
  expect(empty.body.candidates).toHaveLength(0);
  await expect(searchResults(page).getByText('No eligible empty destination was found for a direct room change.', { exact: true })).toBeVisible();
  await searchResults(page).locator('summary').filter({ hasText: 'Room checks before proposed moves' }).click();
  await expect(searchResults(page).getByText(/Room is closed during the session/).first()).toBeVisible();
});

test('changing search inputs clears the previous recommendations before another search', async ({ page }) => {
  await openExplorer(page);
  await submitSearch(page);
  await expect(searchResults(page).locator('article')).toHaveCount(1);
  await page.getByText('Search limits', { exact: true }).click();
  await page.getByLabel('Max candidates', { exact: true }).fill('5');
  await expect(searchResults(page).locator('article')).toHaveCount(0);
  await expect(searchResults(page).getByRole('heading', { name: 'Ready when you are', exact: true })).toBeVisible();
  const { response } = await submitSearch(page);
  expect(response.request().postDataJSON().limits.maxCandidates).toBe(5);
  await page.getByLabel('Search type', { exact: true }).selectOption({ label: 'One lecture relocation or swap' });
  await expect(searchResults(page).locator('article')).toHaveCount(0);
});

test('a rapid click and keyboard submit create only one request while a real reply is delayed', async ({ page }) => {
  await openExplorer(page);
  const release = deferred();
  let posts = 0;
  await page.route(`**${directPath}`, async (route) => {
    posts += 1;
    const response = await route.fetch();
    await release.promise;
    await route.fulfill({ response });
  });
  const find = page.getByRole('button', { name: 'Find rooms', exact: true });
  try {
    await find.focus();
    await find.evaluate((element) => {
      const button = element as HTMLButtonElement;
      const form = button.form;
      if (!form) throw new Error('Room search must be submitted through its form.');
      button.click();
      // A second native form submission exercises the guard before a delayed reply.
      form.requestSubmit();
    });
    await page.keyboard.press('Enter');
    await expect.poll(() => posts).toBe(1);
    await expect(page.getByRole('button', { name: 'Cancel search', exact: true })).toBeVisible();
    const received = page.waitForResponse((response) => new URL(response.url()).pathname === directPath);
    release.resolve();
    expect((await received).status()).toBe(200);
    await expect(searchResults(page).locator('article')).toHaveCount(1);
    expect(posts).toBe(1);
  } finally {
    release.resolve();
  }
});

test('cancellation clears busy state and ignores a late real-service reply', async ({ page }) => {
  await openExplorer(page);
  const held = deferred();
  const release = deferred();
  const finished = deferred();
  await page.route(`**${directPath}`, async (route) => {
    try {
      const response = await route.fetch();
      held.resolve();
      await release.promise;
      await route.fulfill({ response });
    } catch {
      // An aborted browser request may no longer accept the held response.
    } finally {
      finished.resolve();
    }
  });
  try {
    await page.getByRole('button', { name: 'Find rooms', exact: true }).click();
    await held.promise;
    await page.getByRole('button', { name: 'Cancel search', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Find rooms', exact: true })).toBeEnabled();
    await expect(searchResults(page).locator('article')).toHaveCount(0);
    await expect(searchResults(page).getByRole('heading', { name: 'Search cancelled', exact: true })).toBeVisible();
    release.resolve();
    await finished.promise;
    await expect(searchResults(page).locator('article')).toHaveCount(0);
    await expect(searchResults(page).getByRole('heading', { name: 'Search cancelled', exact: true })).toBeVisible();
  } finally {
    release.resolve();
  }
});

test('a search dependency error replaces old results and displays the supplied trace', async ({ page }) => {
  await openExplorer(page);
  await submitSearch(page);
  await page.route(`**${directPath}`, (route) => route.fulfill({
    status: 503,
    json: { code: 'DEPENDENCY_UNAVAILABLE', message: 'Allocation test service is unavailable.', traceId: 'trace-search-test' },
  }));
  await page.getByRole('button', { name: 'Find rooms', exact: true }).click();
  await expect(page.getByText('Allocation test service is unavailable.', { exact: true })).toBeVisible();
  await expect(page.getByText(/trace-search-test/)).toBeVisible();
  await expect(searchResults(page).locator('article')).toHaveCount(0);
});

test('an explicitly intercepted truncated reply is shown as incomplete rather than a complete search', async ({ page }) => {
  await openExplorer(page);
  await page.route(`**${directPath}`, async (route) => {
    const response = await route.fetch();
    const body = await response.json() as SearchResponse;
    await route.fulfill({ response, json: {
      ...body, truncated: true, reasons: [...body.reasons, 'Remaining rooms were not checked in this test response.'],
    } });
  });
  const { body } = await submitSearch(page);
  expect(body.truncated).toBe(true);
  await expect(searchResults(page).getByText(/Remaining rooms were not checked in this test response/)).toBeVisible();
  await expect(searchResults(page).getByText(/incomplete|partial|truncated/i).first()).toBeVisible();
});

test('scenario-catalog failures offer a retry that recovers using the actual API', async ({ page }) => {
  let unavailable = true;
  await page.route('**/allocation/api/scenarios', (route) => unavailable
    ? route.fulfill({ status: 503, json: {
      code: 'DEPENDENCY_UNAVAILABLE', message: 'Scenario catalog test outage.', traceId: 'trace-catalog-test',
    } })
    : route.continue());
  await page.goto('/allocation');
  await expect(page.getByText('Scenario catalog test outage.', { exact: true })).toBeVisible();
  await expect(page.getByText(/trace-catalog-test/)).toBeVisible();
  unavailable = false;
  await page.getByRole('button', { name: 'Retry loading scenarios', exact: true }).click();
  await expect(page.getByLabel('Affected session', { exact: true })).toHaveValue('S007');
  await expect(page.getByRole('button', { name: 'Find rooms', exact: true })).toBeEnabled();
  const { body } = await submitSearch(page);
  expect(body.candidates[0].moves[0].toRoomId).toBe('HALL_A');
});

test('the explorer and real results fit the viewport and expose no booking-write action', async ({ page }, testInfo) => {
  const allocationPosts: string[] = [];
  page.on('request', (incoming) => {
    const path = new URL(incoming.url()).pathname;
    if (incoming.method() === 'POST' && path.startsWith('/allocation/api/')) allocationPosts.push(path);
  });
  await openExplorer(page);
  await submitSearch(page);
  await expect(searchResults(page)).toBeVisible();
  const dimensions = await page.evaluate(() => ({
    content: document.documentElement.scrollWidth, viewport: window.innerWidth,
  }));
  expect(dimensions.content).toBeLessThanOrEqual(dimensions.viewport + 1);
  await expect(page.getByRole('button', { name: /approve|apply|book room/i })).toHaveCount(0);
  expect(allocationPosts).toEqual([directPath]);
  await page.screenshot({ path: testInfo.outputPath('allocation-explorer.png'), fullPage: true });
});

test('the proxy bounds an unfinished request stream and never forwards unsupported operations', async ({ request }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'Proxy streaming does not depend on the viewport.');
  const logPath = path.resolve(fileURLToPath(new URL(".", import.meta.url)), '../test-results/backend-searches.log');
  const backendRequests = () => fs.existsSync(logPath)
    ? fs.readFileSync(logPath, 'utf8').split('\n').filter(Boolean).length : 0;
  const before = backendRequests();
  let ownedRequest: ClientRequest | undefined;
  const startedAt = Date.now();
  try {
    const stalled = await new Promise<{ status: number; body: { code: string; traceId: string } }>((resolve, reject) => {
      ownedRequest = http.request('http://127.0.0.1:3300/allocation/api/candidates', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'Transfer-Encoding': 'chunked' },
      }, (response) => {
        let body = '';
        response.setEncoding('utf8');
        response.on('data', (chunk: string) => { body += chunk; });
        response.on('error', reject);
        response.on('end', () => {
          try { resolve({ status: response.statusCode ?? 0, body: JSON.parse(body) }); } catch (error) { reject(error); }
        });
      });
      ownedRequest.on('error', reject);
      ownedRequest.setTimeout(4000, () => ownedRequest?.destroy(new Error('The proxy request deadline did not complete.')));
      ownedRequest.write('{"scenarioId":"scenario-direct-001"');
      // Leave the JSON and chunked request open to exercise the proxy body-read deadline.
    });
    expect(stalled.status).toBe(504);
    expect(stalled.body.code).toBe('ALLOCATION_TIMEOUT');
    expect(stalled.body.traceId).toBeTruthy();
    expect(Date.now() - startedAt).toBeLessThan(2500);
  } finally {
    ownedRequest?.destroy();
  }
  for (const operation of ['apply', 'delete', 'timetables']) {
    const denied = await request.post(`/allocation/api/${operation}`, { data: {} });
    expect(denied.status()).toBe(404);
  }
  const wrongType = await request.post('/allocation/api/candidates', {
    headers: { 'Content-Type': 'text/plain' }, data: '{}',
  });
  expect(wrongType.status()).toBe(415);
  expect(backendRequests()).toBe(before);
});

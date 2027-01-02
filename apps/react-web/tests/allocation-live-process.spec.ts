import { expect, test } from '@playwright/test';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { startBrowserContractStack } = require('./support/live-allocation-stack.cjs');
let stack: Awaited<ReturnType<typeof startBrowserContractStack>>;
let initialState: Record<string, unknown>;
let baseline: unknown;
const sourceRecords = () => {
  const snapshot = stack.peers.snapshots();
  return { sessions: snapshot.scenarios.map((scenario: { scenarioId: string; sessions: unknown }) => ({ scenarioId: scenario.scenarioId, sessions: scenario.sessions })),
    rooms: snapshot.facilities.rooms, restrictions: snapshot.facilities.restrictions };
};

// These are owned authenticated HTTP contract peers, never the team's deployed
// services. Browser responses are not intercepted or relabelled as live.
test.beforeAll(async () => {
  stack = await startBrowserContractStack();
  initialState = { ...stack.peers.state };
});
test.afterAll(async () => { await stack?.close(); });
test.beforeEach(() => {
  Object.assign(stack.peers.state, initialState);
  stack.peers.requests.length = 0;
  baseline = sourceRecords();
});
test.afterEach(() => {
  expect(sourceRecords()).toEqual(baseline);
  expect(stack.peers.requests.every((request: { authorized: boolean }) => request.authorized)).toBe(true);
  expect(stack.peers.requests.every((request: { method: string; path: string }) => request.method === 'GET'
    || request.method === 'POST' && /^\/api\/scenarios\/[^/]+\/validate$/.test(request.path))).toBe(true);
});

test('authenticated live inputs reject small and closed rooms, score the free room and validate its complete proposal', async ({ page }, info) => {
  const browserHeaders: Record<string, string>[] = [];
  page.on('request', request => { if (new URL(request.url()).pathname.startsWith('/allocation/api/')) browserHeaders.push(request.headers()); });
  await page.goto(`${stack.url}/allocation`);
  await expect(page.getByText('Live service data', { exact: true })).toBeVisible();
  await expect(page.getByLabel('Affected session', { exact: true })).toHaveValue('CONTRACT_DIRECT_TARGET');
  const result = page.waitForResponse(response => new URL(response.url()).pathname === '/allocation/api/candidates');
  await page.getByRole('button', { name: 'Find rooms', exact: true }).click();
  const searched = await result;
  expect(searched.status()).toBe(200);
  const body = await searched.json();
  expect(body.mode).toBe('live');
  expect(body.candidates).toHaveLength(1);
  expect(body.candidates[0].moves[0].toRoomId).toBe(stack.peers.roomIds.free);
  expect(body.roomChecks.find((room: { roomId: string }) => room.roomId === stack.peers.roomIds.small).eligible).toBe(false);
  expect(body.roomChecks.find((room: { roomId: string }) => room.roomId === stack.peers.roomIds.hall).eligible).toBe(false);
  await page.getByRole('button', { name: 'Compare options', exact: true }).click();
  await expect(page.getByTestId('candidate-cost')).toHaveText('1');
  await page.getByRole('button', { name: 'Request Platform validation', exact: true }).click();
  await expect(page.getByTestId('validation-assessment')).toContainText('Platform validation: valid');
  await expect(page.getByText('Platform validated', { exact: true })).toBeVisible();
  expect(stack.peers.requests.find((request: { proposal?: unknown }) => request.proposal).proposal.moves).toEqual(body.candidates[0].moves);
  expect(browserHeaders.every(headers => !headers.authorization)).toBe(true);
  const html = await page.content();
  expect(html).not.toContain(stack.peers.credentials.platformToken);
  expect(html).not.toContain(stack.peers.credentials.facilitiesToken);
  await expect(page.getByRole('button', { name: /approve|apply|book room/i })).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('owned-live-contract-validation.png'), fullPage: true });
});

test('a literal swap sends both moves for validation and keeps rejection distinct from approval', async ({ page }) => {
  await page.goto(`${stack.url}/allocation`);
  await page.getByLabel('Scenario', { exact: true }).selectOption(stack.peers.scenarioIds.swap);
  await expect(page.getByLabel('Affected session', { exact: true })).toHaveValue('CONTRACT_SWAP_TARGET');
  await page.getByLabel('Search type', { exact: true }).selectOption('swap');
  await page.getByRole('button', { name: 'Find rooms', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Search results' }).locator('article')).toHaveCount(1);
  await page.getByRole('button', { name: 'Compare options', exact: true }).click();
  await expect(page.getByTestId('candidate-cost')).toHaveText('104');
  stack.peers.state.validationStatus = 'invalid';
  await page.getByRole('button', { name: 'Request Platform validation', exact: true }).click();
  await expect(page.getByTestId('validation-assessment')).toContainText('Platform validation: invalid');
  const assessed = stack.peers.requests.find((request: { proposal?: unknown }) => request.proposal).proposal;
  expect(assessed.moves).toHaveLength(2);
  expect(new Set(assessed.moves.map((move: { sessionId: string }) => move.sessionId))).toEqual(new Set(['CONTRACT_SWAP_TARGET', 'CONTRACT_SWAP_OTHER']));
  await expect(page.getByText('Platform validated', { exact: true })).toHaveCount(0);
});

test('a complete live search with no qualifying room explains exclusions without fixture alternatives', async ({ page }) => {
  await page.goto(`${stack.url}/allocation`);
  await page.getByLabel('Scenario', { exact: true }).selectOption(stack.peers.scenarioIds.noMatch);
  await expect(page.getByLabel('Affected session', { exact: true })).toHaveValue('CONTRACT_EMPTY_TARGET');
  await page.getByRole('button', { name: 'Find rooms', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'No suitable empty room found', exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Search results' }).locator('article')).toHaveCount(0);
  await expect(page.getByText('Fixture data', { exact: true })).toHaveCount(0);
  expect(stack.peers.requests.some((request: { method: string }) => request.method === 'POST')).toBe(false);
});

test('a changed live revision rejects the old request and reloads current requirements', async ({ page }) => {
  await page.goto(`${stack.url}/allocation`);
  await expect(page.getByLabel('Affected session', { exact: true })).toHaveValue('CONTRACT_DIRECT_TARGET');
  stack.peers.state.revision++;
  await page.getByRole('button', { name: 'Find rooms', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Search results' }).getByRole('alert')).toBeVisible();
  await page.getByRole('button', { name: 'Reload scenario', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Find rooms', exact: true })).toBeEnabled();
  await expect(page.getByText('Live service data', { exact: true })).toBeVisible();
  expect(stack.peers.requests.some((request: { method: string }) => request.method === 'POST')).toBe(false);
});

test('a disconnected provider leaves the source live and offers no automatic demonstration fallback', async ({ page }) => {
  stack.peers.state.facilitiesDisconnected = true;
  await page.goto(`${stack.url}/allocation`);
  await expect(page.getByText('Live service data', { exact: true })).toBeVisible();
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Find rooms', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Use demo scenarios', exact: true })).toHaveCount(0);
  await expect(page.getByText('Fixture data', { exact: true })).toHaveCount(0);
  const options = await page.getByLabel('Scenario', { exact: true }).locator('option').allTextContents();
  expect(options.join(' ')).not.toContain('Single relocation');
});

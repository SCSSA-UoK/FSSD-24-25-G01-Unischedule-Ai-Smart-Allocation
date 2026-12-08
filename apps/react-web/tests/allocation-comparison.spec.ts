import { expect, test, type Page } from "@playwright/test";

const STORAGE_KEY = "unischedule.allocation.comparison.v1";
const scorePath = "/allocation/api/score";

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  return { promise, resolve };
}

async function openExplorer(page: Page) {
  await page.goto("/allocation");
  await expect(page.getByLabel("Affected session", { exact: true })).toHaveValue("S007");
  await expect(page.getByRole("button", { name: "Find rooms", exact: true })).toBeEnabled();
}

async function search(page: Page, scenarioId = "scenario-relocation-001", kind = "swap") {
  const scenario = page.getByLabel("Scenario", { exact: true });
  if (await scenario.inputValue() !== scenarioId) {
    const loaded = page.waitForResponse((response) => new URL(response.url()).pathname === `/allocation/api/scenarios/${scenarioId}`);
    await scenario.selectOption(scenarioId);
    expect((await loaded).status()).toBe(200);
  }
  await expect(page.getByLabel("Affected session", { exact: true })).toHaveValue("S007");
  await page.getByLabel("Search type", { exact: true }).selectOption(kind);
  const path = kind === "direct" ? "/allocation/api/candidates" : kind === "multi" ? "/allocation/api/multi-step" : "/allocation/api/room-swaps";
  const received = page.waitForResponse((response) => new URL(response.url()).pathname === path && response.request().method() === "POST");
  await page.getByRole("button", { name: "Find rooms", exact: true }).click();
  const response = await received;
  expect(response.status()).toBe(200);
  await expect(page.getByRole("button", { name: "Compare options", exact: true })).toBeEnabled();
  return response;
}

async function compare(page: Page, expectedStatus = 200) {
  const scored = page.waitForResponse((response) => new URL(response.url()).pathname === scorePath && response.request().method() === "POST");
  await page.getByRole("button", { name: "Compare options", exact: true }).click();
  const response = await scored;
  expect(response.status()).toBe(expectedStatus);
  await expect(page).toHaveURL(/\/allocation\/compare$/);
  return response;
}

test("comparison uses real server scoring and previews both relocation moves without changing the source", async ({ page }, testInfo) => {
  const posts: string[] = [];
  page.on("request", (incoming) => {
    const path = new URL(incoming.url()).pathname;
    if (incoming.method() === "POST" && path.startsWith("/allocation/api/")) posts.push(path);
  });
  await openExplorer(page);
  await search(page);
  const response = await compare(page);
  const body = await response.json();
  expect(body.rankedCandidates[0].cost).toBe(103);
  expect(body.rankedCandidates[0].validationStatus).toBe("pending");
  const submitted = response.request().postDataJSON();
  expect(Object.keys(submitted).sort()).toEqual([
    "affectedSessionId", "allowedMoveCount", "candidates", "facilitiesVersion", "scenarioId", "scenarioRevision",
  ]);
  expect(Object.keys(submitted.candidates[0]).sort()).toEqual(["candidateId", "moves"]);
  expect(submitted.candidates[0].moves).toHaveLength(2);
  await expect(page.getByRole("heading", { name: "Candidate comparison", exact: true })).toBeVisible();
  await expect(page.getByTestId("candidate-cost").first()).toHaveText("103");
  await expect(page.getByTestId("preview-S001").locator("td").nth(1)).toHaveText("HALL_A");
  await expect(page.getByTestId("preview-S001").locator("td").nth(2)).toHaveText("ROOM_C");
  await expect(page.getByTestId("preview-S007").locator("td").nth(1)).toHaveText("Unassigned");
  await expect(page.getByTestId("preview-S007").locator("td").nth(2)).toHaveText("HALL_A");
  await expect(page.getByTestId("preview-S002").locator("td").nth(2)).toHaveText("LAB_A");
  await expect(page.getByTestId("unchanged-count")).toHaveText("1 unchanged sessions");
  await expect(page.getByText("allocation-cost-v1", { exact: true })).toBeVisible();
  const source = await (await page.request.get("/allocation/api/scenarios/scenario-relocation-001")).json();
  expect(source.sessions.find((session: { sessionId: string }) => session.sessionId === "S001").roomId).toBe("HALL_A");
  expect(source.sessions.find((session: { sessionId: string }) => session.sessionId === "S007").roomId).toBeNull();
  expect(posts).toEqual(["/allocation/api/room-swaps", scorePath]);
  await expect(page.getByRole("button", { name: /approve|apply|book room/i })).toHaveCount(0);
  const dimensions = await page.evaluate(() => ({ content: document.documentElement.scrollWidth, viewport: window.innerWidth }));
  expect(dimensions.content).toBeLessThanOrEqual(dimensions.viewport + 1);
  await page.screenshot({ path: testInfo.outputPath("allocation-comparison.png"), fullPage: true });
});

test("a real unavailable validation request is shown explicitly with its trace reference", async ({ page }) => {
  await openExplorer(page);
  await search(page);
  await compare(page);
  const received = page.waitForResponse((response) => new URL(response.url()).pathname === "/allocation/api/validate");
  await page.getByRole("button", { name: "Request Platform validation", exact: true }).click();
  const response = await received;
  expect(response.status()).toBe(503);
  const body = await response.json();
  expect(body.code).toBe("PLATFORM_VALIDATION_UNAVAILABLE");
  const alert = page.getByRole("main").getByRole("alert");
  await expect(alert.getByText("Platform validation unavailable", { exact: true })).toBeVisible();
  await expect(alert.getByText(body.message, { exact: true })).toBeVisible();
  await expect(alert.getByText(new RegExp(body.traceId))).toBeVisible();
  await expect(page.getByText("Pending validation", { exact: true })).toBeVisible();
});

test("missing and corrupted browser drafts do not create invented comparisons", async ({ page }) => {
  let scoringCalls = 0;
  page.on("request", (incoming) => { if (new URL(incoming.url()).pathname === scorePath) scoringCalls += 1; });
  await page.goto("/allocation/compare");
  await expect(page.getByRole("heading", { name: "No candidates to compare", exact: true })).toBeVisible();
  await page.evaluate((key) => sessionStorage.setItem(key, "{invalid"), STORAGE_KEY);
  await page.reload();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("temporary comparison is invalid");
  await expect(page.getByRole("link", { name: "Run a new search", exact: true })).toBeVisible();
  expect(scoringCalls).toBe(0);
});

test("a newer scenario revision is rejected before any scoring request", async ({ page }) => {
  await openExplorer(page);
  await search(page);
  let scoringCalls = 0;
  page.on("request", (incoming) => { if (new URL(incoming.url()).pathname === scorePath) scoringCalls += 1; });
  await page.route("**/allocation/api/scenarios/scenario-relocation-001", async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    // This explicitly intercepted response simulates an upstream revision change.
    await route.fulfill({ response, json: { ...body, scenarioRevision: body.scenarioRevision + 1 } });
  });
  await page.getByRole("button", { name: "Compare options", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Comparison is stale", exact: true })).toBeVisible();
  await expect(page.getByTestId("candidate-cost")).toHaveCount(0);
  expect(scoringCalls).toBe(0);
});

test("browser-supplied costs are stripped and replaced by real server-calculated components", async ({ page }) => {
  await openExplorer(page);
  await search(page);
  await compare(page);
  await page.evaluate((key) => {
    const draft = JSON.parse(sessionStorage.getItem(key)!);
    draft.result.data.candidates[0].cost = -999;
    draft.result.data.candidates[0].costBreakdown = { totalUnusedSeats: -999 };
    sessionStorage.setItem(key, JSON.stringify(draft));
  }, STORAGE_KEY);
  const scored = page.waitForResponse((response) => new URL(response.url()).pathname === scorePath);
  await page.reload();
  const response = await scored;
  expect(response.status()).toBe(200);
  expect(response.request().postDataJSON().candidates[0].cost).toBeUndefined();
  expect(response.request().postDataJSON().candidates[0].costBreakdown).toBeUndefined();
  await expect(page.getByTestId("candidate-cost").first()).toHaveText("103");
  await expect(page.getByText("-999", { exact: true })).toHaveCount(0);
});

test("a tampered destination is rejected by the actual scorer rather than previewed", async ({ page }) => {
  await openExplorer(page);
  await search(page);
  await compare(page);
  await page.evaluate((key) => {
    const draft = JSON.parse(sessionStorage.getItem(key)!);
    draft.result.data.candidates[0].moves[0].toRoomId = "ROOM_MISSING";
    sessionStorage.setItem(key, JSON.stringify(draft));
  }, STORAGE_KEY);
  const scored = page.waitForResponse((response) => new URL(response.url()).pathname === scorePath);
  await page.reload();
  const response = await scored;
  expect(response.status()).toBe(422);
  const body = await response.json();
  expect(body.code).toBe("INVALID_CANDIDATE");
  await expect(page.getByRole("heading", { name: "Comparison could not be accepted", exact: true })).toBeVisible();
  await expect(page.getByRole("main").getByRole("alert")).toContainText(body.traceId);
  await expect(page.getByTestId("candidate-cost")).toHaveCount(0);
  await expect(page.getByTestId("preview-S001")).toHaveCount(0);
});

test("a late comparison source reply cannot replace a newer direct comparison", async ({ page }) => {
  await openExplorer(page);
  await search(page);
  const held = deferred();
  const release = deferred();
  const finished = deferred();
  let scoringCalls = 0;
  page.on("request", (incoming) => { if (new URL(incoming.url()).pathname === scorePath) scoringCalls += 1; });
  await page.route("**/allocation/api/scenarios/scenario-relocation-001", async (route) => {
    try {
      const response = await route.fetch();
      held.resolve();
      await release.promise;
      await route.fulfill({ response });
    } catch { /* Aborted browser reads need not accept the held reply. */ }
    finally { finished.resolve(); }
  });
  try {
    await page.getByRole("button", { name: "Compare options", exact: true }).click();
    await held.promise;
    await page.getByRole("link", { name: "Back to allocation explorer", exact: true }).click();
    await expect(page).toHaveURL(/\/allocation$/);
    await expect(page.getByRole("button", { name: "Find rooms", exact: true })).toBeEnabled();
    release.resolve();
    await finished.promise;
    await search(page, "scenario-direct-001", "direct");
    await compare(page);
    await expect(page.getByTestId("candidate-cost").first()).toHaveText("2");
    await expect(page.getByRole("heading", { name: "Direct room", exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Relocation", exact: true })).toHaveCount(0);
    await expect(page.getByTestId("preview-S001").locator("td").nth(1)).toHaveText("ROOM_C");
    expect(scoringCalls).toBe(1);
  } finally { release.resolve(); }
});

test("a real bounded chain comparison previews all three moves and its full cost", async ({ page }) => {
  await openExplorer(page);
  const searched = await search(page, "scenario-chain-001", "multi");
  const searchBody = await searched.json();
  expect(searchBody.candidates[0].moves).toHaveLength(3);
  const scored = await compare(page);
  const body = await scored.json();
  expect(body.rankedCandidates[0].kind).toBe("chain");
  expect(body.rankedCandidates[0].cost).toBe(203.5);
  await expect(page.getByRole("heading", { name: "Two-displacement chain", exact: true })).toBeVisible();
  await expect(page.getByTestId("candidate-cost").first()).toHaveText("203.5");
  for (const [sessionId, roomId] of [["S001", "ROOM_C"], ["S003", "ROOM_D"], ["S007", "HALL_A"]]) {
    await expect(page.getByTestId(`preview-${sessionId}`).locator("td").nth(2)).toHaveText(roomId);
  }
  const dimensions = await page.evaluate(() => ({ content: document.documentElement.scrollWidth, viewport: window.innerWidth }));
  expect(dimensions.content).toBeLessThanOrEqual(dimensions.viewport + 1);
});

test("selecting another real ranked option changes only the copied preview", async ({ page }) => {
  const posts: string[] = [];
  page.on("request", (incoming) => {
    const path = new URL(incoming.url()).pathname;
    if (incoming.method() === "POST" && path.startsWith("/allocation/api/")) posts.push(path);
  });
  await openExplorer(page);
  const sourcePath = "/allocation/api/scenarios/scenario-options-001";
  const beforeResponse = await page.request.get(sourcePath);
  expect(beforeResponse.status()).toBe(200);
  const before = await beforeResponse.json();
  await search(page, "scenario-options-001", "direct");
  const scored = await compare(page);
  const body = await scored.json();
  expect(body.rankedCandidates.map((candidate: { cost: number }) => candidate.cost)).toEqual([1, 2]);
  await expect(page.getByTestId("candidate-cost")).toHaveCount(2);
  await expect(page.getByTestId("candidate-cost").nth(0)).toHaveText("1");
  await expect(page.getByTestId("candidate-cost").nth(1)).toHaveText("2");
  const selectedCost = page.getByRole("heading", { name: "Cost breakdown", exact: true }).locator("..").locator("strong");
  const target = page.getByTestId("preview-S007");
  await expect(page.getByRole("button", { name: "Preview option 1", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(selectedCost).toHaveText("1");
  await expect(target.locator("td").nth(1)).toHaveText("Unassigned");
  await expect(target.locator("td").nth(2)).toHaveText("ROOM_ALT");
  await page.getByRole("button", { name: "Preview option 2", exact: true }).click();
  await expect(page.getByRole("button", { name: "Preview option 2", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(selectedCost).toHaveText("2");
  await expect(target.locator("td").nth(1)).toHaveText("Unassigned");
  await expect(target.locator("td").nth(2)).toHaveText("HALL_A");
  const afterResponse = await page.request.get(sourcePath);
  expect(afterResponse.status()).toBe(200);
  expect(await afterResponse.json()).toEqual(before);
  expect(posts).toEqual(["/allocation/api/candidates", scorePath]);
});

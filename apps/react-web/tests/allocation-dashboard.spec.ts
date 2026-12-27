import { expect, test, type Page } from "@playwright/test";

const catalogPath = "/allocation/api/scenarios";
const overview = (page: Page) => page.getByRole("region", { name: "Allocation workspace", exact: true });
const history = (page: Page) => overview(page).getByRole("region", { name: "Recorded run history", exact: true });
const scenarios = (page: Page) => overview(page).getByRole("region", { name: "Scenario inputs", exact: true });

async function mockPlatform(page: Page) {
  const lecturer = { id: "dashboard-lecturer", displayName: "Dashboard test lecturer", departmentName: "Test department" };
  const session = {
    id: "dashboard-reference", academicYear: "2024/2025", yearOfStudy: 2, dayOfWeek: "MONDAY",
    startTime: "09:00", endTime: "11:00", roomCode: "TEST ROOM", moduleCodes: ["TEST2201"],
    moduleTitle: "Dashboard reference module", group: "A", reportedLecturerIds: [lecturer.id],
  };
  await page.route("**/platform-api/**", (route) => {
    const pathname = new URL(route.request().url()).pathname;
    const json = pathname.endsWith("/reference-data/status")
      ? { lecturers: 1, referenceSessions: 1, courseAssociations: 1, officialTimetable: false }
      : pathname.endsWith("/lecturers") ? [lecturer]
        : pathname.endsWith("/timetable") ? { lecturer, sessions: [session], caution: "Reference records only." }
          : [session];
    return route.fulfill({ json });
  });
}

// Explicit analytics response fixtures exercise rendering, not database durability or live integration.
function metrics(url: string, runs = 3, candidates = 5) {
  const query = new URL(url).searchParams;
  return {
    source: "allocation-run-history", historical: true,
    window: { from: query.get("from"), to: query.get("to") }, maxRuns: 1000, truncated: false,
    totals: { runs, completed: runs, truncated: 0, errors: 0, fixtureRuns: runs, liveRuns: 0, unknownModeRuns: 0,
      candidateOccurrences: candidates, validatedCandidateOccurrences: 0 },
    operations: { direct: runs, "single-displacement": 0, "multi-step": 0, score: 0, validate: 0 },
    searchOutcomes: { completeWithCandidates: runs, completeWithoutCandidates: 0, truncatedWithCandidates: 0, truncatedWithoutCandidates: 0, errors: 0 },
    candidateStatuses: { pending: candidates, invalid: 0, stale: 0, valid: 0, unclassified: 0 },
    latency: { sampleCount: runs, p50Ms: runs ? 2 : null, p95Ms: runs ? 4 : null, maxMs: runs ? 4 : null },
    excluded: { invalidRecords: 0, missingLatency: 0 }, limitations: ["Candidate occurrences can repeat across runs."],
  };
}

test.beforeEach(async ({ page }) => { await mockPlatform(page); });

test("the timetable workspace exposes actual scenario inputs, an explicit UTC history window and Allocation navigation", async ({ page }) => {
  let analyticsUrl = "";
  await page.route("**/allocation/api/analytics?*", (route) => {
    analyticsUrl = route.request().url();
    return route.fulfill({ json: metrics(analyticsUrl) });
  });
  const actualCatalog = page.waitForResponse((response) => new URL(response.url()).pathname === catalogPath);
  await page.goto("/timetable");
  const catalog = await (await actualCatalog).json();
  expect(catalog.mode).toBe("fixture");
  await expect(overview(page).getByTestId("dashboard-scenario-count")).toHaveText(String(catalog.scenarios.length));
  await expect(overview(page).getByText("Fixture scenarios · demonstration data", { exact: true })).toBeVisible();
  await expect(overview(page).getByTestId("dashboard-run-count")).toHaveText("3");
  await expect(overview(page).getByTestId("dashboard-candidate-count")).toHaveText("5");
  const query = new URL(analyticsUrl).searchParams;
  expect(query.get("from")).toMatch(/T00:00:00\.000Z$/);
  expect(query.get("to")).toMatch(/T00:00:00\.000Z$/);
  expect(Date.parse(query.get("to")!) - Date.parse(query.get("from")!)).toBe(7 * 86400000);
  await expect(overview(page).getByText(/do not represent applied room bookings or lecturer availability/)).toBeVisible();
  await expect(page.locator(".lecturer-list").getByRole("button", { name: /Dashboard test lecturer/ })).toBeVisible();
  const menu = page.getByRole("button", { name: "Open navigation", exact: true });
  if (await menu.isVisible()) await menu.click();
  const allocationLink = page.getByRole("complementary", { name: "Main navigation" }).getByRole("link", { name: "Room Allocation", exact: true });
  await expect(allocationLink).toBeVisible();
  await expect(allocationLink).toHaveAttribute("href", "/allocation");
  if (await menu.isVisible()) await page.getByRole("button", { name: "Close navigation", exact: true }).last().click();
  await expect(overview(page).getByRole("link", { name: "Saved results", exact: true })).toHaveAttribute("href", "/allocation/results");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);

  await overview(page).getByRole("link", { name: "Open allocation explorer", exact: true }).click();
  await expect(page).toHaveURL(/\/allocation$/);
  await expect(page.getByRole("heading", { name: "Allocation explorer", exact: true })).toBeVisible();
  await page.goBack();
  await expect(overview(page)).toBeVisible();
  await overview(page).getByRole("link", { name: "Run analytics", exact: true }).click();
  await expect(page).toHaveURL(/\/allocation\/analytics$/);
  await expect(page.getByRole("heading", { name: "Allocation analytics", exact: true })).toBeVisible();
});

test("unavailable storage leaves the scenario panel usable and retries to an honest zero history", async ({ page }) => {
  let unavailable = true;
  let catalogReads = 0;
  page.on("request", (request) => { if (new URL(request.url()).pathname === catalogPath) catalogReads++; });
  await page.route("**/allocation/api/analytics?*", (route) => unavailable
    ? route.fulfill({ status: 503, json: { code: "RUN_STORAGE_UNAVAILABLE", message: "Storage is disabled for this check.", traceId: "dashboard-storage-trace" } })
    : route.fulfill({ json: metrics(route.request().url(), 0, 0) }));
  await page.goto("/timetable");
  await expect(scenarios(page).getByTestId("dashboard-scenario-count")).toBeVisible();
  await expect(history(page).getByText("Run storage unavailable", { exact: true })).toBeVisible();
  await expect(history(page).getByText("dashboard-storage-trace", { exact: true })).toBeVisible();
  await expect(history(page).getByTestId("dashboard-run-count")).toHaveCount(0);
  await expect(history(page).getByTestId("dashboard-candidate-count")).toHaveCount(0);
  const before = catalogReads;
  unavailable = false;
  await history(page).getByRole("button", { name: "Retry run summary", exact: true }).click();
  await expect(history(page).getByTestId("dashboard-run-count")).toHaveText("0");
  await expect(history(page).getByTestId("dashboard-candidate-count")).toHaveText("0");
  await expect(history(page).getByText("No saved allocation runs were recorded in this period.", { exact: true })).toBeVisible();
  expect(catalogReads).toBe(before);
  await expect(page.locator(".lecturer-list").getByRole("button", { name: /Dashboard test lecturer/ })).toBeVisible();
});

test("scenario failures retry independently without hiding recorded measurements", async ({ page }) => {
  let unavailable = true;
  let historyReads = 0;
  await page.route(`**${catalogPath}`, (route) => unavailable
    ? route.fulfill({ status: 503, json: { code: "DEPENDENCY_UNAVAILABLE", message: "Scenario source test outage." } })
    : route.fulfill({ json: { mode: "live", scenarios: [] } }));
  await page.route("**/allocation/api/analytics?*", (route) => {
    historyReads++;
    return route.fulfill({ json: metrics(route.request().url()) });
  });
  await page.goto("/timetable");
  await expect(scenarios(page).getByText("Scenario source test outage.", { exact: true })).toBeVisible();
  await expect(scenarios(page).getByTestId("dashboard-scenario-count")).toHaveCount(0);
  await expect(history(page).getByTestId("dashboard-run-count")).toHaveText("3");
  const before = historyReads;
  unavailable = false;
  await scenarios(page).getByRole("button", { name: "Retry scenario overview", exact: true }).click();
  await expect(scenarios(page).getByTestId("dashboard-scenario-count")).toHaveText("0");
  await expect(scenarios(page).getByText("Live service scenarios · proposals remain pending", { exact: true })).toBeVisible();
  await expect(scenarios(page).getByText("No searchable scenarios are currently published by the service.", { exact: true })).toBeVisible();
  expect(historyReads).toBe(before);
});

test("missing measurements are rejected and limited returned history remains labelled", async ({ page }) => {
  let malformed = true;
  await page.route("**/allocation/api/analytics?*", (route) => {
    const body = metrics(route.request().url(), 1000, 20);
    return route.fulfill({ json: malformed ? { ...body, totals: { runs: 1000 } } : { ...body, truncated: true } });
  });
  await page.goto("/timetable");
  await expect(history(page).getByText("The run summary service returned an unexpected response.", { exact: true })).toBeVisible();
  await expect(history(page).getByTestId("dashboard-run-count")).toHaveCount(0);
  await expect(history(page).getByTestId("dashboard-candidate-count")).toHaveCount(0);
  await expect(scenarios(page).getByTestId("dashboard-scenario-count")).toBeVisible();
  malformed = false;
  await history(page).getByRole("button", { name: "Retry run summary", exact: true }).click();
  await expect(history(page).getByTestId("dashboard-run-count")).toHaveText("1000");
  await expect(history(page).getByTestId("dashboard-candidate-count")).toHaveText("20");
  await expect(history(page).getByText(/Limited history sample: these counts describe at most the newest 1000 runs/)).toBeVisible();
});

test("a loading scenario source does not replace available history or directory data with zero", async ({ page }) => {
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route(`**${catalogPath}`, async (route) => {
    await held;
    await route.fulfill({ json: { mode: "fixture", scenarios: [{ scenarioId: "dashboard-scenario", name: "Dashboard scenario" }] } });
  });
  await page.route("**/allocation/api/analytics?*", (route) => route.fulfill({ json: metrics(route.request().url()) }));
  try {
    await page.goto("/timetable");
    await expect(scenarios(page).getByText("Loading allocation scenarios…", { exact: true })).toBeVisible();
    await expect(scenarios(page).getByTestId("dashboard-scenario-count")).toHaveCount(0);
    await expect(history(page).getByTestId("dashboard-run-count")).toHaveText("3");
    await expect(page.locator(".lecturer-list").getByRole("button", { name: /Dashboard test lecturer/ })).toBeVisible();
    release();
    await expect(scenarios(page).getByTestId("dashboard-scenario-count")).toHaveText("1");
    await expect(scenarios(page).getByText("Loading allocation scenarios…", { exact: true })).toHaveCount(0);
  } finally { release(); }
});

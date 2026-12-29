import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import path from "node:path";
import type { DataMode, RoomMove } from "../src/pages/Allocation/_lib/types";

// These intercepted responses exercise the live UI contract, not real peer-service integration.
type Evidence = {
  source: "fixture" | "platform"; reportedStatus: "valid" | "invalid" | "stale";
  validationReference: string; validatedAt: string; scenarioRevision: number; facilitiesVersion: string;
  conflicts: { code: string; message: string; sessionIds: string[] }[];
};
type Candidate = {
  candidateId: string; rank: number; kind: string; validationStatus: string; moves: RoomMove[];
  cost: number; costBreakdown: Record<string, unknown>; reasons: string[]; validationEvidence?: Evidence;
};
type Score = {
  runId: string; mode: DataMode; scope: string; validationStatus: string;
  scenarioId: string; scenarioRevision: number; facilitiesVersion: string;
  scoringPolicy: unknown; rankedCandidates: Candidate[]; reasons: string[];
};
type Validation = Score & { validationSource: "fixture" | "platform"; validatedCandidates: Candidate[] };

async function interceptContract(page: Page, mode: DataMode = "live") {
  const control: {
    mode: DataMode; detailsMode: DataMode; searchMode: DataMode;
    reportedStatus: Evidence["reportedStatus"]; change?: (value: Validation) => void;
    fixtureDemoExplicit?: boolean; validationHeaders?: Record<string, string>;
    validationFailure?: { status: number; code: string };
  } = { mode, detailsMode: mode, searchMode: mode, reportedStatus: "valid" };
  let scored: Score | null = null;
  await page.route("**/allocation/api/scenarios", async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    const direct = body.scenarios.find((scenario: { scenarioId: string }) => scenario.scenarioId === "scenario-direct-001");
    await route.fulfill({ response, headers: { ...response.headers(), "x-allocation-data-source": control.mode, "x-allocation-demo-explicit": String(control.fixtureDemoExplicit ?? control.mode === "fixture") }, json: {
      mode: control.mode, scenarios: [{ scenarioId: direct.scenarioId, name: "Intercepted contract scenario" }],
    } });
  });
  await page.route("**/allocation/api/scenarios/scenario-direct-001", async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, headers: { ...response.headers(), "x-allocation-data-source": control.detailsMode, "x-allocation-demo-explicit": String(control.detailsMode === "fixture") }, json: { ...await response.json(), mode: control.detailsMode } });
  });
  await page.route("**/allocation/api/candidates", async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, headers: { ...response.headers(), "x-allocation-data-source": control.searchMode, "x-allocation-demo-explicit": String(control.searchMode === "fixture") }, json: { ...await response.json(), mode: control.searchMode } });
  });
  await page.route("**/allocation/api/score", async (route) => {
    const response = await route.fetch();
    scored = { ...await response.json(), mode: control.mode } as Score;
    await route.fulfill({ response, headers: { ...response.headers(), "x-allocation-data-source": control.mode, "x-allocation-demo-explicit": String(control.mode === "fixture") }, json: scored });
  });
  await page.route("**/allocation/api/validate", async (route) => {
    if (!scored) throw new Error("The comparison must be scored before validation is requested.");
    if (control.validationFailure) return route.fulfill({ status: control.validationFailure.status,
      headers: { "x-allocation-data-source": control.mode }, json: {
        code: control.validationFailure.code, message: "The source revision changed. Reload current inputs.", traceId: "contract-stale-reference",
      } });
    const candidate = structuredClone(scored.rankedCandidates[0]);
    const source = control.mode === "live" ? "platform" : "fixture";
    candidate.validationStatus = source === "fixture" && control.reportedStatus === "valid" ? "pending" : control.reportedStatus;
    candidate.validationEvidence = {
      source, reportedStatus: control.reportedStatus, validationReference: "contract-validation-001",
      validatedAt: new Date().toISOString().replace(/\.\d{3}Z$/, "Z"),
      scenarioRevision: scored.scenarioRevision, facilitiesVersion: scored.facilitiesVersion,
      conflicts: control.reportedStatus === "invalid" ? [{
        code: "LECTURER_CONFLICT", message: "Contract fixture: lecturer is unavailable.", sessionIds: [candidate.moves[0].sessionId],
      }] : [],
    };
    const body: Validation = {
      ...scored, scope: "platform-validation", validationSource: source,
      validationStatus: source === "fixture" ? "pending" : candidate.validationStatus,
      rankedCandidates: [candidate],
      validatedCandidates: source === "platform" && candidate.validationStatus === "valid" ? [structuredClone(candidate)] : [],
    };
    control.change?.(body);
    await route.fulfill({ status: 200, headers: { "x-allocation-data-source": control.mode, "x-allocation-demo-explicit": String(control.mode === "fixture"), ...control.validationHeaders }, json: body });
  });
  return control;
}

async function openSearch(page: Page) {
  await page.goto("/allocation");
  const session = page.getByLabel("Affected session", { exact: true });
  await expect(session).toHaveValue("S001");
  await session.selectOption("S007");
  await expect(page.getByRole("button", { name: "Find rooms", exact: true })).toBeEnabled();
}

async function compare(page: Page) {
  const searched = page.waitForResponse((response) => new URL(response.url()).pathname === "/allocation/api/candidates");
  await page.getByRole("button", { name: "Find rooms", exact: true }).click();
  expect((await searched).status()).toBe(200);
  const scored = page.waitForResponse((response) => new URL(response.url()).pathname === "/allocation/api/score");
  await page.getByRole("button", { name: "Compare options", exact: true }).click();
  expect((await scored).status()).toBe(200);
  await expect(page.getByTestId("candidate-cost").first()).toHaveText("2");
}

async function validate(page: Page) {
  const received = page.waitForResponse((response) => new URL(response.url()).pathname === "/allocation/api/validate");
  await page.getByRole("button", { name: "Request Platform validation", exact: true }).click();
  expect((await received).status()).toBe(200);
}

test("implicit fixture defaults require a deliberate demo choice before loading session requirements", async ({ page }) => {
  const control = await interceptContract(page, "fixture");
  control.fixtureDemoExplicit = false;
  let detailReads = 0;
  page.on("request", request => { if (new URL(request.url()).pathname === "/allocation/api/scenarios/scenario-direct-001") detailReads++; });
  await page.goto("/allocation");
  await expect(page.getByRole("button", { name: "Use demo scenarios", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Find rooms", exact: true })).toBeDisabled();
  expect(detailReads).toBe(0);
  await page.getByRole("button", { name: "Use demo scenarios", exact: true }).click();
  await expect(page.getByLabel("Affected session", { exact: true })).toHaveValue("S001");
  await expect(page.getByRole("button", { name: "Find rooms", exact: true })).toBeEnabled();
  expect(detailReads).toBeGreaterThan(0);
});

test("a live provider's incomplete-data response preserves the mode and shows safe missing fields", async ({ page }) => {
  await page.route("**/allocation/api/scenarios", route => route.fulfill({ status: 422,
    headers: { "x-allocation-data-source": "live" }, json: {
      code: "DEPENDENCY_DATA_INCOMPLETE", message: "Required source data is incomplete.", traceId: "contract-incomplete-reference",
      details: { provider: "platform", fields: ["sessions.registeredStudents"] },
    } }));
  await page.goto("/allocation");
  await expect(page.getByText("Live service data", { exact: true })).toBeVisible();
  await expect(page.getByText("Required dated session or room facts are missing.", { exact: true })).toBeVisible();
  await expect(page.getByText("Input provider: Platform.", { exact: true })).toBeVisible();
  await expect(page.getByText("sessions.registeredStudents", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Use demo scenarios", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Find rooms", exact: true })).toBeDisabled();
});

test("only a matching acknowledged persistence response exposes an assessment history link", async ({ page }) => {
  const control = await interceptContract(page);
  const runId = "run-10000000-0000-4000-8000-000000000026";
  control.change = body => { body.runId = runId; };
  control.validationHeaders = { "x-allocation-persistence": "enabled", "x-allocation-run-id": runId,
    location: `/allocation/api/results/${runId}` };
  await openSearch(page); await compare(page); await validate(page);
  await expect(page.getByRole("link", { name: "View saved assessment", exact: true })).toHaveAttribute("href", `/allocation/results/${runId}`);
  control.validationHeaders.location = "https://untrusted.example/results";
  await validate(page);
  await expect(page.getByRole("link", { name: "View saved assessment", exact: true })).toHaveCount(0);
  await expect(page.getByLabel("Assessment history")).toContainText("Assessment storage link unavailable");
});

test("a revision rejection blocks repeated validation until a new search", async ({ page }) => {
  const control = await interceptContract(page);
  control.validationFailure = { status: 409, code: "STALE_SCENARIO" };
  await openSearch(page); await compare(page);
  const received = page.waitForResponse(response => new URL(response.url()).pathname === "/allocation/api/validate");
  await page.getByRole("button", { name: "Request Platform validation", exact: true }).click();
  expect((await received).status()).toBe(409);
  await expect(page.getByText("Scenario or room facts changed", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Request Platform validation", exact: true })).toBeDisabled();
  await expect(page.getByRole("link", { name: "Run a new search", exact: true })).toBeVisible();
});

test("intercepted live contracts retain pending search/scoring and display bound fresh Platform evidence", async ({ page }, testInfo) => {
  await interceptContract(page);
  await openSearch(page);
  await expect(page.getByText("Live service data", { exact: true })).toBeVisible();
  await expect(page.getByText(/These are fictional scenarios/)).toHaveCount(0);
  await compare(page);
  await expect(page.getByText("Live service data", { exact: true })).toBeVisible();
  await expect(page.getByText("Pending validation", { exact: true })).toBeVisible();
  const mode = await page.evaluate(() => JSON.parse(sessionStorage.getItem("unischedule.allocation.comparison.v1")!).result.data.mode);
  expect(mode).toBe("live");
  await validate(page);
  const assessment = page.getByTestId("validation-assessment");
  await expect(assessment.getByRole("heading", { name: "Platform validation: valid", exact: true })).toBeVisible();
  await expect(assessment.getByText("contract-validation-001", { exact: true })).toBeVisible();
  await expect(assessment).toContainText("Assessed at");
  await expect(assessment).toContainText("not approval or a timetable update");
  await expect(page.getByText("Platform validated", { exact: true })).toBeVisible();
  await expect(page.getByText(/This is mock evidence/)).toHaveCount(0);
  await expect(page.getByRole("button", { name: /approve|apply|book room/i })).toHaveCount(0);
  await page.screenshot({ path: path.resolve(fileURLToPath(new URL(".", import.meta.url)), `../test-results/live-contract-${testInfo.project.name}.png`), fullPage: true });
});

test("intercepted fixture evidence still cannot turn reported validity into Platform validation", async ({ page }) => {
  await interceptContract(page, "fixture");
  await openSearch(page);
  await compare(page);
  await validate(page);
  await expect(page.getByTestId("validation-assessment").getByRole("heading", { name: "Fixture validation: pending", exact: true })).toBeVisible();
  await expect(page.getByText(/This is mock evidence and does not establish authoritative validity/)).toBeVisible();
  await expect(page.getByText("Platform validated", { exact: true })).toHaveCount(0);
  await expect(page.getByText("Pending validation", { exact: true })).toBeVisible();
});

test("a catalog and detail source-mode mismatch prevents a search", async ({ page }) => {
  const control = await interceptContract(page);
  control.detailsMode = "fixture";
  await page.goto("/allocation");
  await expect(page.getByRole("main").getByRole("alert")).toContainText("data source changed");
  await expect(page.getByRole("button", { name: "Find rooms", exact: true })).toBeDisabled();
  control.mode = "fixture";
  control.detailsMode = "fixture";
  await page.getByRole("button", { name: "Reload scenario", exact: true }).click();
  await expect(page.getByText("Fixture data", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Find rooms", exact: true })).toBeEnabled();
});

test("a result from a different data mode cannot be rendered as a live proposal", async ({ page }) => {
  const control = await interceptContract(page);
  control.searchMode = "fixture";
  await openSearch(page);
  await page.getByRole("button", { name: "Find rooms", exact: true }).click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("unexpected response");
  await expect(page.getByRole("region", { name: "Search results" }).locator("article")).toHaveCount(0);
});

test("switching data mode makes a browser draft stale even when all IDs and versions match", async ({ page }) => {
  const control = await interceptContract(page);
  await openSearch(page);
  await compare(page);
  control.detailsMode = "fixture";
  let scoreCalls = 0;
  page.on("request", (incoming) => { if (new URL(incoming.url()).pathname === "/allocation/api/score") scoreCalls += 1; });
  await page.reload();
  await expect(page.getByRole("heading", { name: "Comparison is stale", exact: true })).toBeVisible();
  await expect(page.getByTestId("candidate-cost")).toHaveCount(0);
  expect(scoreCalls).toBe(0);
});

test("inconsistent intercepted live evidence never receives a valid assessment", async ({ page }) => {
  const control = await interceptContract(page);
  await openSearch(page);
  await compare(page);
  const changes: ((body: Validation) => void)[] = [
    (body) => { body.rankedCandidates[0].moves[0].toRoomId = "ROOM_MISSING"; },
    (body) => { body.rankedCandidates[0].validationEvidence!.scenarioRevision += 1; },
    (body) => { body.rankedCandidates[0].validationEvidence!.validatedAt = new Date(Date.now() - 61000).toISOString().replace(/\.\d{3}Z$/, "Z"); },
    (body) => { body.validatedCandidates = []; },
    (body) => { body.rankedCandidates[0].validationEvidence!.conflicts = [{ code: "CONFLICT", message: "Contradicts a valid report.", sessionIds: ["S007"] }]; },
    (body) => { body.validationSource = "fixture"; },
    (body) => { body.rankedCandidates[0].validationEvidence!.validationReference = ""; },
  ];
  for (const change of changes) {
    control.change = change;
    await validate(page);
    await expect(page.getByRole("main").getByRole("alert")).toContainText("Platform response could not be trusted");
    await expect(page.getByTestId("validation-assessment")).toHaveCount(0);
    await expect(page.getByText("Platform validated", { exact: true })).toHaveCount(0);
  }
});

test("intercepted live conflict and stale assessments keep their distinct statuses", async ({ page }) => {
  const control = await interceptContract(page);
  await openSearch(page);
  await compare(page);
  control.reportedStatus = "invalid";
  await validate(page);
  await expect(page.getByTestId("validation-assessment")).toContainText("Platform validation: invalid");
  await expect(page.getByTestId("validation-assessment")).toContainText("lecturer is unavailable");
  await expect(page.getByText("Platform invalid", { exact: true })).toBeVisible();
  control.reportedStatus = "stale";
  await validate(page);
  await expect(page.getByTestId("validation-assessment")).toContainText("Platform validation: stale");
  await expect(page.getByText("Platform evidence stale", { exact: true })).toBeVisible();
});

test("a displayed fresh live assessment expires when the browser clock passes its evidence lifetime", async ({ page }) => {
  await page.clock.install({ time: new Date() });
  await interceptContract(page);
  await openSearch(page);
  await compare(page);
  await validate(page);
  await expect(page.getByText("Platform validated", { exact: true })).toBeVisible();
  await page.clock.fastForward(61001);
  await expect(page.getByTestId("validation-assessment")).toContainText("Platform validation: stale");
  await expect(page.getByText("Platform validated", { exact: true })).toHaveCount(0);
});

test("analytics distinguishes intercepted live counts and does not invent counts for older contracts", async ({ page }) => {
  let reportLiveCount = true;
  await page.route("**/allocation/api/analytics?*", (route) => {
    const query = new URL(route.request().url()).searchParams;
    return route.fulfill({ status: 200, json: {
      source: "allocation-run-history", historical: true,
      window: { from: query.get("from"), to: query.get("to") }, maxRuns: 1000, truncated: false,
      totals: { runs: 6, completed: 6, truncated: 0, errors: 0, fixtureRuns: 3, ...(reportLiveCount ? { liveRuns: 2 } : {}), unknownModeRuns: 1, candidateOccurrences: 6, validatedCandidateOccurrences: 1 },
      operations: { direct: 3, "single-displacement": 0, "multi-step": 0, score: 2, validate: 1 },
      searchOutcomes: { completeWithCandidates: 3, completeWithoutCandidates: 0, truncatedWithCandidates: 0, truncatedWithoutCandidates: 0, errors: 0 },
      candidateStatuses: { pending: 5, valid: 1, invalid: 0, stale: 0, unclassified: 0 },
      latency: { sampleCount: 6, p50Ms: 5, p95Ms: 8, maxMs: 10 },
      excluded: { invalidRecords: 0, missingLatency: 0 }, limitations: ["Intercepted UI contract measurements, not real operational evidence."],
    } });
  });
  await page.goto("/allocation/analytics");
  await expect(page.getByTestId("analytics-live-count")).toHaveText("2");
  await expect(page.getByText("Fixture runs", { exact: true }).locator("..").locator("strong")).toHaveText("3");
  reportLiveCount = false;
  await page.getByRole("button", { name: "Refresh analytics", exact: true }).click();
  await expect(page.getByTestId("analytics-live-count")).toHaveText("Not reported");
});

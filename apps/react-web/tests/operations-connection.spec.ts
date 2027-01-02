import { expect, test, type Page } from "@playwright/test";

const isolatedCase = {
  caseId: "case-isolated-outage", disruptionId: "disruption-isolated-outage", scenarioId: "outage-2027-01-11",
  scenarioRevision: 2, priority: "high", status: "awaiting_approval", constraintSyncStatus: "synced",
  applicationId: null, version: 3, createdAt: "2027-01-11T08:00:00+05:30",
};
const plan = {
  recoveryPlanId: "plan-isolated-outage", candidateId: "candidate-isolated-outage", scenarioRevision: 2,
  validationStatus: "valid", isMockValidation: true, explanation: "Explicit browser-test recommendation.", planHash: "browser-test-only",
  moves: [{ sessionId: "SESSION_TEST", fromRoomId: "ROOM_CLOSED", toRoomId: "ROOM_AVAILABLE",
    startAt: "2027-01-11T09:00:00+05:30", endAt: "2027-01-11T11:00:00+05:30" }],
};
const emptyReport = {
  summary: { totalDisruptions: 0, totalCases: 0, openBacklogCount: 0, appliedCases: 0, rejectedCases: 0,
    noSolutionCases: 0, failedCases: 0, appliedRecoveryRate: null, applicationSuccessRate: null },
  disruptionsByType: {}, disruptionsByPriority: {},
  notifications: { total: 0, delivered: 0, failed: 0, deliveryRate: null },
};

// Every Operations request is fulfilled here. These tests never call a running
// Operations/Platform/Agent service or assert real AI/integration readiness.
async function interceptOperations(page: Page) {
  const control = {
    unavailable: false, malformed: false, reportUnavailable: false, detailsUnavailable: false,
    items: [] as typeof isolatedCase[], delayCases: Promise.resolve(), devSessions: 0, actionRequests: 0,
    allowCreate: false, createPayloads: [] as Record<string, unknown>[],
  };
  await page.route(/\/operations\//, async route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const headers = { "access-control-allow-origin": "*", "access-control-allow-methods": "GET, POST, PATCH, OPTIONS",
      "access-control-allow-headers": "content-type, authorization" };
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    if (path === "/operations/auth/dev-token") {
      control.devSessions++;
      return route.fulfill({ headers, json: { token: "explicit-browser-test-session", userId: "admin-test", role: "admin" } });
    }
    if (request.method() !== "GET") {
      control.actionRequests++;
      if (path === "/operations/disruptions") {
        control.createPayloads.push(request.postDataJSON() as Record<string, unknown>);
        if (control.allowCreate) return route.fulfill({ status: 201, headers, json: {
          disruptionId: "disruption-isolated-report", caseId: "case-isolated-report", status: "reported",
        } });
      }
      return route.fulfill({ status: 503, headers, json: { message: "Test action not available." } });
    }
    if (path === "/operations/recovery-cases") {
      await control.delayCases;
      return route.fulfill({ status: control.unavailable ? 503 : 200, headers,
        json: control.unavailable ? { message: "Test provider unavailable." }
          : control.malformed ? { unexpected: [] } : { items: control.items } });
    }
    if (path === "/operations/reports") return route.fulfill({ status: control.reportUnavailable ? 503 : 200, headers,
      json: control.reportUnavailable ? { message: "Report unavailable." } : emptyReport });
    if (path.endsWith("/recommendations")) return route.fulfill({ status: control.detailsUnavailable ? 503 : 200,
      headers, json: control.detailsUnavailable ? { message: "Recommendations unavailable." } : { plans: [plan] } });
    if (path.endsWith("/history") || path === "/operations/notifications") return route.fulfill({ headers, json: { items: [] } });
    return route.fulfill({ status: 404, headers, json: { message: "Isolated test route not found." } });
  });
  return control;
}

async function fillOutageReport(page: Page) {
  await page.getByRole("combobox", { name: "Type", exact: true }).selectOption("room_maintenance");
  await page.getByLabel("Scenario ID", { exact: true }).fill("room-outage-2027-01-11-direct");
  await page.getByLabel("Scenario revision", { exact: true }).fill("1");
  await page.getByLabel("Session ID", { exact: true }).fill("OUTAGE_TARGET");
  await page.getByLabel("Room ID", { exact: true }).fill("A7406");
  await page.getByLabel("Start time (Asia/Colombo)", { exact: true }).fill("2027-01-11T09:00");
  await page.getByLabel("End time (Asia/Colombo)", { exact: true }).fill("2027-01-11T12:00");
  await page.getByLabel("Description", { exact: true }).fill("Room A7 406 is closed for the isolated January demonstration.");
}

test("the room-outage form sends the entered revision and January closure interval with an explicit Colombo offset", async ({ page }) => {
  const control = await interceptOperations(page);
  control.allowCreate = true;
  await page.goto("/operations");
  for (const label of ["Scenario ID", "Scenario revision", "Session ID", "Lecturer ID", "Start time (Asia/Colombo)", "End time (Asia/Colombo)"]) {
    await expect(page.getByLabel(label, { exact: true })).toHaveValue("");
  }
  await fillOutageReport(page);
  const created = page.waitForResponse(response => new URL(response.url()).pathname === "/operations/disruptions");
  await page.getByRole("button", { name: "Create Disruption & Recovery Case", exact: true }).click();
  expect((await created).status()).toBe(201);
  expect(control.createPayloads).toHaveLength(1);
  expect(control.createPayloads[0]).toMatchObject({
    type: "room_maintenance", scenarioId: "room-outage-2027-01-11-direct", scenarioRevision: 1,
    affectedSessionIds: ["OUTAGE_TARGET"], roomId: "A7406", timezone: "Asia/Colombo",
    startAt: "2027-01-11T09:00:00+05:30", endAt: "2027-01-11T12:00:00+05:30",
  });
  await expect(page.getByText("No recovery cases found.", { exact: true })).toBeVisible();
  await expect(page.getByText("case-demo-01", { exact: true })).toHaveCount(0);
});

test("a reversed room-outage interval is rejected locally without reporting a disruption", async ({ page }) => {
  const control = await interceptOperations(page);
  control.allowCreate = true;
  await page.goto("/operations");
  await fillOutageReport(page);
  await page.getByLabel("End time (Asia/Colombo)", { exact: true }).fill("2027-01-11T08:59");
  await page.getByRole("button", { name: "Create Disruption & Recovery Case", exact: true }).click();
  await expect(page.getByText("Enter a valid Asia/Colombo start and end time. The end must be after the start.", { exact: true })).toBeVisible();
  expect(control.createPayloads).toHaveLength(0);
  expect(control.actionRequests).toBe(0);
});

test("Operations distinguishes loading from a confirmed empty queue and requests no automatic demo session", async ({ page }) => {
  const control = await interceptOperations(page);
  let release!: () => void;
  control.delayCases = new Promise<void>(resolve => { release = resolve; });
  await page.goto("/operations");
  await expect(page.getByText("Loading recovery cases...", { exact: true })).toBeVisible();
  await expect(page.getByText("No recovery cases found.", { exact: true })).toHaveCount(0);
  await expect(page.getByText("case-demo-01", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Refreshing...", exact: true })).toBeDisabled();
  release();
  await expect(page.getByText("No recovery cases found.", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Recovery Case Queue (0)", exact: true })).toBeVisible();
  expect(control.devSessions).toBe(0);
  expect(control.actionRequests).toBe(0);
});

test("an unavailable Operations provider shows an error and retries without fictional cases or zero-valued reports", async ({ page }, testInfo) => {
  const control = await interceptOperations(page);
  control.unavailable = true;
  await page.goto("/operations");
  await expect(page.getByRole("alert")).toContainText("Operations records could not be loaded");
  await expect(page.getByRole("heading", { name: "Recovery Case Queue (Unavailable)", exact: true })).toBeVisible();
  await expect(page.getByText("case-demo-01", { exact: true })).toHaveCount(0);
  await expect(page.getByText("No recovery cases found.", { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Reports", exact: true }).click();
  await expect(page.getByText("Operations report unavailable. Refresh when the service is ready.", { exact: true })).toBeVisible();
  await expect(page.getByText("Total Cases", { exact: true })).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath("operations-provider-unavailable.png"), fullPage: true });
  control.unavailable = false;
  control.items = [isolatedCase];
  await page.getByRole("button", { name: "Retry Operations", exact: true }).click();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await page.getByRole("button", { name: "Incident Board", exact: true }).click();
  await expect(page.getByText(isolatedCase.caseId, { exact: true })).toBeVisible();
  expect(control.devSessions).toBe(0);
  expect(control.actionRequests).toBe(0);
});

test("a failed refresh clears the selected recommendation and cannot leave stale approval actions", async ({ page }) => {
  const control = await interceptOperations(page);
  control.items = [isolatedCase];
  await page.goto("/operations");
  await expect(page.getByText(isolatedCase.caseId, { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Switch Dev JWT", exact: true }).click();
  await expect(page.getByText("admin-test (admin)", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Approvals & Apply", exact: true }).click();
  await expect(page.getByRole("button", { name: "Approve Plan", exact: true })).toBeEnabled();
  control.unavailable = true;
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("Operations records could not be loaded");
  await expect(page.getByRole("button", { name: "Approve Plan", exact: true })).toHaveCount(0);
  await expect(page.getByText(plan.recoveryPlanId, { exact: true })).toHaveCount(0);
  expect(control.devSessions).toBe(1);
  expect(control.actionRequests).toBe(0);
});

test("a malformed queue is an error and unavailable reports do not erase legitimate case records", async ({ page }) => {
  const control = await interceptOperations(page);
  control.malformed = true;
  await page.goto("/operations");
  await expect(page.getByRole("alert")).toContainText("Operations records could not be loaded");
  control.malformed = false;
  control.reportUnavailable = true;
  control.items = [isolatedCase];
  await page.getByRole("button", { name: "Retry Operations", exact: true }).click();
  await expect(page.getByText(isolatedCase.caseId, { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Reports", exact: true }).click();
  await expect(page.getByText("Operations report unavailable. Refresh when the service is ready.", { exact: true })).toBeVisible();
  await expect(page.getByText("Total Cases", { exact: true })).toHaveCount(0);
});

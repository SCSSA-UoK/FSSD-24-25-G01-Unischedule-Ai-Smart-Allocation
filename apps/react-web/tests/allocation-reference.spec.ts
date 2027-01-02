import { expect, test, type Page } from "@playwright/test";
import type { PlatformReferenceRecords, PlatformReferenceSession } from "../src/pages/Allocation/_lib/reference-records";

const referencePath = "/allocation/api/reference-sessions";
const panel = (page: Page) => page.getByRole("region", { name: "Imported Platform records", exact: true });
const missing = [
  { code: "DATE_REQUIRED", message: "A dated teaching occurrence is required; a weekday is not a calendar date." },
  { code: "ENROLLMENT_REQUIRED", message: "Registered student count is not recorded." },
  { code: "EQUIPMENT_REQUIRED", message: "Equipment requirements and working computer needs are not recorded." },
  { code: "ROOM_FACTS_REQUIRED", message: "Verified room capacities and equipment are required." },
  { code: "COVERAGE_UNVERIFIED", message: "Complete room occupancy and lecturer availability are not verified." },
];

// Intercepted rows exercise the public reference contract; these are not university records.
function referenceSession(overrides: Partial<PlatformReferenceSession> = {}): PlatformReferenceSession {
  return {
    id: "reference-record-1", originalSessionId: "source-session-1", academicYear: "2024/2025", semester: "1",
    editVersion: null, registeredStudents: null, requiredFacilities: null, requiredWorkingComputers: null, studentGroupIds: null,
    yearOfStudy: 2, dayOfWeek: "MONDAY", startTime: "09:00", endTime: "11:00", roomCode: "A7 406",
    moduleCodes: ["TEST2201"], moduleTitle: "Reference module for browser checks", sessionType: "Lecture", group: "Group A",
    reportedLecturerIds: ["reported-lecturer-1"], lecturerAssignmentStatus: "reported-unverified",
    roomOccupancyKnown: false, studentGroupsVerified: null, sourceFile: "reference-timetable.csv", sourceRevision: "reference-v1",
    simulationOnly: true, facultyAuthorizedForLiveUse: false, readiness: { canSearch: false, missing }, ...overrides,
  };
}

function referenceResponse(sessions = [referenceSession(), referenceSession({
  id: "reference-record-2", originalSessionId: null, dayOfWeek: " Tuesday ", roomCode: "LAB 2",
  moduleCodes: ["TEST2302"], moduleTitle: "Second reference module", reportedLecturerIds: [],
  roomOccupancyKnown: null, studentGroupsVerified: false, simulationOnly: null, facultyAuthorizedForLiveUse: null,
})]): PlatformReferenceRecords {
  return {
    source: "platform-reference", purpose: "reference-only", fetchedAt: "2026-12-09T04:00:00.000Z",
    officialTimetable: false,
    counts: { lecturers: 12, referenceSessions: 25, courseAssociations: null, receivedSessions: sessions.length },
    countMatchesReported: false, warnings: ["Only received records are shown; absence does not establish availability."], sessions,
  };
}

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  return { promise, resolve };
}

test("the real reference route reads the isolated Platform peer through the gateway", async ({ request }) => {
  // The test runner owns an empty loopback peer, rather than reading a personal or deployed database.
  const response = await request.get(referencePath);
  expect(response.status()).toBe(200);
  expect(response.headers()["cache-control"]).toContain("no-store");
  const body = await response.json();
  expect(body.source).toBe("platform-reference");
  expect(body.purpose).toBe("reference-only");
  expect(body.counts.receivedSessions).toBe(0);
  expect(body.sessions).toEqual([]);
  expect((await request.get(`${referencePath}?url=https%3A%2F%2Fexample.com`)).status()).toBe(404);
  expect((await request.post(referencePath, { data: {} })).status()).toBe(404);
});

test("imported records expose source proof and unknown facts without becoming scenario-search inputs", async ({ page }) => {
  let candidatePosts = 0;
  page.on("request", (request) => {
    if (request.method() === "POST" && new URL(request.url()).pathname === "/allocation/api/candidates") candidatePosts++;
  });
  await page.route(`**${referencePath}`, (route) => route.fulfill({ json: referenceResponse() }));
  await page.goto("/allocation");
  const imported = panel(page);
  await expect(imported.getByText("Connected · reference only", { exact: true })).toBeVisible();
  await expect(imported.getByText("Official timetable: No", { exact: true })).toBeVisible();
  await expect(imported.locator("time")).toHaveAttribute("datetime", "2026-12-09T04:00:00.000Z");
  await expect(imported.getByLabel("Imported session", { exact: true })).toHaveValue("");
  await expect(imported.getByText("Reported course associations", { exact: true }).locator("..")).toContainText("Not recorded");
  await expect(imported.getByText(/received session count does not establish complete source coverage/)).toBeVisible();

  await imported.getByLabel("Imported session", { exact: true }).selectOption("reference-record-1");
  await expect(imported.getByRole("heading", { name: "Reference module for browser checks", exact: true })).toBeVisible();
  await expect(imported.getByText("Source file", { exact: true }).locator("..")).toContainText("reference-timetable.csv");
  await expect(imported.getByText("Source revision", { exact: true }).locator("..")).toContainText("reference-v1");
  await expect(imported.getByText("Room occupancy known", { exact: true }).locator("..")).toContainText("No");
  await expect(imported.getByText("Student groups verified", { exact: true }).locator("..")).toContainText("Not recorded");
  await expect(imported.getByText("Simulation only", { exact: true }).locator("..")).toContainText("Yes");
  await expect(imported.getByText("Faculty authorized for live use", { exact: true }).locator("..")).toContainText("No");
  for (const item of missing) await expect(imported.getByText(item.message, { exact: true })).toBeVisible();
  await expect(imported.getByRole("button", { name: "Room search unavailable", exact: true })).toBeDisabled();
  await expect(imported.getByRole("spinbutton")).toHaveCount(0);
  expect(candidatePosts).toBe(0);

  // Existing scenario search still uses its own canonical S007 target, never a selected reference ID.
  await expect(page.getByLabel("Affected session", { exact: true })).toHaveValue("S007");
  const posted = page.waitForRequest((request) => request.method() === "POST"
    && new URL(request.url()).pathname === "/allocation/api/candidates");
  await page.getByRole("button", { name: "Find rooms", exact: true }).click();
  expect((await posted).postDataJSON().affectedSessionId).toBe("S007");
  await expect(page.getByRole("region", { name: "Search results" }).locator("article")).toHaveCount(1);
  expect(candidatePosts).toBe(1);
});

test("weekday and text filters clear old selection and report no matches", async ({ page }) => {
  await page.route(`**${referencePath}`, (route) => route.fulfill({ json: referenceResponse() }));
  await page.goto("/allocation");
  const imported = panel(page);
  await expect(imported.getByLabel("Imported session", { exact: true }).locator("option")).toHaveCount(3);
  await imported.getByLabel("Imported session", { exact: true }).selectOption("reference-record-1");
  await imported.getByLabel("Imported weekday", { exact: true }).selectOption("TUESDAY");
  await expect(imported.getByLabel("Imported session", { exact: true })).toHaveValue("");
  await expect(imported.getByLabel("Imported session", { exact: true }).locator("option")).toHaveCount(2);
  await imported.getByLabel("Filter imported records", { exact: true }).fill("LAB 2");
  await imported.getByLabel("Imported session", { exact: true }).selectOption("reference-record-2");
  await expect(imported.getByText("Room occupancy known", { exact: true }).locator("..")).toContainText("Not recorded");
  await expect(imported.getByText("Student groups verified", { exact: true }).locator("..")).toContainText("No");
  await imported.getByLabel("Filter imported records", { exact: true }).fill("no-such-module");
  await expect(imported.getByText("No imported records match these filters.", { exact: true })).toBeVisible();
  await expect(imported.getByLabel("Imported session", { exact: true })).toBeDisabled();
  await expect(imported.getByRole("heading", { name: "Second reference module", exact: true })).toHaveCount(0);
});

test("reference outages can retry to an honest empty response without blocking scenario search", async ({ page }) => {
  let unavailable = true;
  await page.route(`**${referencePath}`, (route) => unavailable
    ? route.fulfill({ status: 503, json: { code: "PLATFORM_REFERENCE_UNAVAILABLE", message: "Reference peer test outage.", traceId: "trace-reference-test" } })
    : route.fulfill({ json: referenceResponse([]) }));
  await page.goto("/allocation");
  const imported = panel(page);
  await expect(imported.getByText("Reference peer test outage.", { exact: true })).toBeVisible();
  await expect(imported.getByText("trace-reference-test", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Find rooms", exact: true })).toBeEnabled();
  unavailable = false;
  await imported.getByRole("button", { name: "Retry imported records", exact: true }).click();
  await expect(imported.getByText("Platform returned no imported reference sessions. No allocation facts have been invented.", { exact: true })).toBeVisible();
  await expect(imported.getByText("Connection unavailable", { exact: true })).toHaveCount(0);
  await expect(imported.getByLabel("Imported session", { exact: true })).toHaveCount(0);
});

test("an unexpected searchable reference response is rejected", async ({ page }) => {
  const body = referenceResponse();
  const invalid = { ...body, sessions: [{ ...body.sessions[0], readiness: { canSearch: true, missing: [] } }],
    counts: { ...body.counts, receivedSessions: 1 } };
  await page.route(`**${referencePath}`, (route) => route.fulfill({ json: invalid }));
  await page.goto("/allocation");
  await expect(panel(page).getByText("The imported-records service returned an unexpected response.", { exact: true })).toBeVisible();
  await expect(panel(page).getByText("Connected · reference only", { exact: true })).toHaveCount(0);
  await expect(panel(page).getByLabel("Imported session", { exact: true })).toHaveCount(0);
});

test("refresh ignores a late earlier response and keeps only the latest source revision", async ({ page }) => {
  const held = deferred();
  const release = deferred();
  const finished = deferred();
  let reads = 0;
  await page.route(`**${referencePath}`, async (route) => {
    reads++;
    if (reads === 1) {
      held.resolve();
      await release.promise;
      try { await route.fulfill({ json: referenceResponse() }); } catch { /* The refreshed request can be aborted. */ }
      finally { finished.resolve(); }
    } else {
      await route.fulfill({ json: referenceResponse([referenceSession({ id: "latest-reference", sourceRevision: "reference-v2" })]) });
    }
  });
  try {
    await page.goto("/allocation");
    await held.promise;
    await expect(panel(page).getByText("Loading imported Platform records…", { exact: true })).toBeVisible();
    await panel(page).getByRole("button", { name: "Refresh imported records", exact: true }).click();
    await expect(panel(page).getByLabel("Imported session", { exact: true }).locator("option")).toHaveCount(2);
    await panel(page).getByLabel("Imported session", { exact: true }).selectOption("latest-reference");
    await expect(panel(page).getByText("Source revision", { exact: true }).locator("..")).toContainText("reference-v2");
    release.resolve();
    await finished.promise;
    await expect(panel(page).getByLabel("Imported session", { exact: true })).toHaveValue("latest-reference");
    await expect(panel(page).getByText("reference-v1", { exact: true })).toHaveCount(0);
    expect(reads).toBe(2);
  } finally { release.resolve(); }
});

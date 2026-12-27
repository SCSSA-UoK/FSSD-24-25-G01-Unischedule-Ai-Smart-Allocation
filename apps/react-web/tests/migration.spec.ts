import { test, expect } from "@playwright/test";

const routes = [
  ["/", "Academic dashboard"],
  ["/timetable", "Timetable Explorer"],
  ["/degree-timetables", "Programme & Modules"],
  ["/facilities", "Campus Facilities"],
  ["/simulations", "Simulations"],
  ["/allocation", "Allocation explorer"],
  ["/allocation/compare", "Candidate comparison"],
  ["/allocation/analytics", "Allocation analytics"],
  ["/allocation/results", "Saved allocation run"],
];
for (const [route, title] of routes) {
  test(`direct navigation and refresh render ${route}`, async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    if (route === "/facilities") await page.route("**/api/facilities", request => request.fulfill({ json: [] }));
    const response = await page.goto(route);
    expect(response?.status()).toBe(200);
    const heading = page.getByRole("heading", { name: title, level: 1, exact: true });
    await expect(heading).toBeVisible();
    await page.reload();
    await expect(heading).toBeVisible();
    expect(errors).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  });
}

const testRooms = [
  { _id: "mongo-a", id: "room-a", code: "A8 303", name: "Test room A", building: "A8", floor: "", type: null, capacity: null, status: "Unknown", equipment: [] },
  { _id: "mongo-b", id: "room-b", code: "B1 303", name: "Test room B", building: "B1", floor: "1", type: "Laboratory", capacity: 40, status: "Available", equipment: ["Projector"] },
];

test("Facilities lists API rooms, retains filters and disables writes", async ({ page }) => {
  await page.route("**/api/facilities", route => route.fulfill({ json: testRooms }));
  await page.route("**/api/facilities/mongo-b", route => route.fulfill({ json: testRooms[1] }));
  await page.goto("/facilities");
  await page.getByLabel("Search rooms").fill("303");
  await expect(page.getByRole("button", { name: /View details for/ })).toHaveCount(2);
  await page.getByRole("combobox", { name: "Building", exact: true }).selectOption("B1");
  await expect(page.getByRole("button", { name: /View details for/ })).toHaveCount(1);
  await page.getByRole("combobox", { name: "Facility type" }).selectOption("Laboratory");
  await page.getByRole("combobox", { name: "Status", exact: true }).selectOption("Available");
  await page.getByRole("button", { name: "View details for B1 303" }).click();
  const details = page.getByRole("dialog");
  await expect(details).toContainText("room-b");
  await expect(details).toContainText("40 seats");
  await expect(details.getByRole("button", { name: "Edit" })).toBeDisabled();
  await expect(details.getByRole("button", { name: "Delete" })).toBeDisabled();
  await details.getByRole("button", { name: "Close facility details" }).click();
  await expect(page.getByRole("button", { name: "+ Register Room" })).toBeDisabled();
  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(page.getByText("Capacity unconfirmed", { exact: true }).first()).toBeVisible();
});

test("Facilities shows loading, an error, retry, and empty directory", async ({ page }) => {
  let fail = true;
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/api/facilities", async route => {
    await pending;
    return fail ? route.fulfill({ status: 503, json: { message: "Unavailable" } }) : route.fulfill({ json: [] });
  });
  await page.goto("/facilities");
  await expect(page.getByText("Loading facilities", { exact: false })).toBeVisible();
  release();
  await expect(page.getByRole("alert")).toContainText("Facilities could not be loaded");
  await expect(page.getByRole("button", { name: /View details for/ })).toHaveCount(0);
  fail = false;
  await page.getByRole("button", { name: "Retry" }).click();
  await expect(page.getByText("No facilities have been recorded.")).toBeVisible();
});

test("Facilities detail retries an outdated backend using the encoded MongoDB identity", async ({ page }) => {
  const room = { ...testRooms[0], _id: "local:test A1", id: "synthetic-1", code: "TEST A1", notes: "Synthetic note" };
  let outdated = true;
  await page.route("**/api/facilities", route => route.fulfill({ json: [room] }));
  await page.route("**/api/facilities/local%3Atest%20A1", route => outdated
    ? route.fulfill({ status: 502, json: { message: "The Facilities backend does not support room details. Restart the Facilities service with the current branch, then retry." } })
    : route.fulfill({ json: room }));
  await page.goto("/facilities");
  await page.getByRole("button", { name: "View details for TEST A1" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("alert")).toContainText("Restart the Facilities service");
  outdated = false;
  await dialog.getByRole("button", { name: "Retry" }).click();
  await expect(dialog).toContainText("local:test A1");
  await expect(dialog).toContainText("synthetic-1");
  await expect(dialog).toContainText("Synthetic note");
  await expect(dialog.getByRole("button", { name: "Edit", exact: true })).toBeDisabled();
});

test("a failed Platform request leaves navigation and Facilities usable", async ({ page }) => {
  await page.route("**/platform-api/**", route => route.fulfill({ status: 503, json: { message: "Platform unavailable for this test" } }));
  await page.route("**/api/facilities", route => route.fulfill({ json: testRooms }));
  await page.goto("/timetable");
  await expect(page.locator(".error").first()).toBeVisible();
  const menu = page.getByRole("button", { name: "Open navigation" });
  if (await menu.isVisible()) await menu.click();
  await page.getByRole("link", { name: "Campus Facilities", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Campus Facilities", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /View details for/ })).toHaveCount(2);
});

test("failed reference totals preserve a usable lecturer directory and can be retried", async ({ page }) => {
  let failTotals = true;
  const lecturer = { id: "dashboard-test-lecturer", displayName: "Dashboard test lecturer" };
  await page.route("**/platform-api/**", (route) => {
    const pathname = new URL(route.request().url()).pathname;
    if (pathname.endsWith("/reference-data/status")) return failTotals
      ? route.fulfill({ status: 503, json: { message: "Totals unavailable for this test" } })
      : route.fulfill({ json: { lecturers: 1, referenceSessions: 0, courseAssociations: 0 } });
    if (pathname.endsWith("/timetable")) return route.fulfill({ json: { lecturer, sessions: [] } });
    return route.fulfill({ json: pathname.endsWith("/lecturers") ? [lecturer] : [] });
  });
  await page.goto("/timetable");
  await expect(page.getByText("Reference totals could not be loaded.", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: lecturer.displayName, exact: true })).toBeVisible();
  // The redesign hides the old hero; retain checks of its recorded summary values.
  await expect(page.locator(".stats").getByText("—", { exact: true })).toHaveCount(3);
  failTotals = false;
  await page.getByRole("button", { name: "Retry timetable data", exact: true }).click();
  await expect(page.locator(".stats strong")).toHaveText(["1", "0", "0"]);
  await expect(page.getByText("Reference totals could not be loaded.", { exact: true })).toHaveCount(0);
});

test("a failed room lookup reports the failure without claiming an empty schedule", async ({ page }) => {
  await page.route("**/platform-api/**", (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith("/reference-sessions") && url.search) {
      return route.fulfill({ status: 503, json: { message: "Room lookup unavailable for this test" } });
    }
    return route.fulfill({ json: url.pathname.endsWith("/status")
      ? { lecturers: 0, referenceSessions: 0, courseAssociations: 0 } : [] });
  });
  await page.goto("/timetable");
  await page.getByRole("button", { name: "Room & day lookup", exact: true }).click();
  await page.getByRole("button", { name: "Find sessions", exact: true }).click();
  await expect(page.locator(".room-panel .error")).toBeVisible();
  await expect(page.getByText("No recorded sessions found.", { exact: true })).toHaveCount(0);
});

test("the Academic Dashboard shows recorded totals and weekday sessions and retries unavailable totals", async ({ page }) => {
  let failTotals = true;
  await page.route("**/platform-api/reference-data/status", route => failTotals
    ? route.fulfill({ status: 503, json: { message: "Summary unavailable" } })
    : route.fulfill({ json: { lecturers: 7, referenceSessions: 12, courseAssociations: 3 } }));
  await page.route("**/platform-api/reference-sessions", route => route.fulfill({ json: [
    { id: "dashboard-monday", moduleCodes: ["TEST2201"], moduleTitle: "Dashboard module", dayOfWeek: "MONDAY", startTime: "09:00", endTime: "11:00", roomCode: "TEST ROOM", yearOfStudy: 2 },
  ] }));
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Academic dashboard", exact: true, level: 1 })).toBeVisible();
  const indicators = page.getByRole("region", { name: "Academic overview", exact: true });
  const indicator = (label: string) => indicators.getByRole("article").filter({ hasText: label }).locator("strong");
  await expect(page.getByRole("status")).toContainText("The Platform summary is unavailable.");
  await expect(indicator("Lecturer directory")).toHaveText("\u2014");
  await expect(indicator("Weekly sessions")).toHaveText("\u2014");
  await expect(indicator("Rooms recorded")).toHaveText("1");
  await expect(indicator("Modules recorded")).toHaveText("1");
  await expect(indicators).toBeVisible();
  await expect(page.getByRole("row").filter({ hasText: "TEST2201" })).toContainText("TEST ROOM");
  failTotals = false;
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(indicator("Lecturer directory")).toHaveText("7");
  await expect(indicator("Weekly sessions")).toHaveText("12");
  await expect(page.getByRole("status")).toHaveCount(0);
  await page.getByRole("combobox", { name: "Select weekday", exact: true }).selectOption("TUESDAY");
  await expect(page.getByText("No sessions found for this weekday.", { exact: true })).toBeVisible();
  await page.getByRole("combobox", { name: "Select weekday", exact: true }).selectOption("MONDAY");
  await expect(page.getByRole("row").filter({ hasText: "TEST2201" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
});

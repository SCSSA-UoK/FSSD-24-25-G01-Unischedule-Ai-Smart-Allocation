import { test, expect } from "@playwright/test";

test.skip(process.env.LIVE_PLATFORM !== "1", "Set LIVE_PLATFORM=1 with a running, imported Platform service.");

test("real lecturer filters, room lookup and degree timetable filters", async ({ page, request }) => {
  const response = await request.get("/platform-api/reference-sessions");
  expect(response.ok()).toBe(true);
  const sessions = await response.json();
  expect(sessions.length).toBeGreaterThan(0);
  await page.goto("/timetable");
  await expect(page.locator(".lecturer-item").first()).toBeVisible();
  await page.getByRole("combobox", { name: "Year of study", exact: true }).selectOption("1");
  await page.getByRole("combobox", { name: "Year of study", exact: true }).selectOption("ALL");
  await page.getByRole("button", { name: "Room & day lookup", exact: true }).click();
  const session = sessions.find((item: { roomCode?: string }) => item.roomCode);
  await page.getByLabel("Room code", { exact: true }).fill(session.roomCode);
  const found = page.waitForResponse(reply => new URL(reply.url()).pathname === "/platform-api/reference-sessions" && new URL(reply.url()).searchParams.has("roomCode"));
  await page.getByRole("button", { name: "Find sessions", exact: true }).click();
  expect((await found).ok()).toBe(true);
  await expect(page.locator(".session-card").first()).toBeVisible();
  await page.goto("/degree-timetables");
  await page.getByRole("combobox", { name: "Degree / module group", exact: true }).selectOption("ALL");
  await page.getByRole("combobox", { name: "Year of study", exact: true }).selectOption(String(session.yearOfStudy || 1));
  await expect(page.getByRole("combobox", { name: "Academic year / semester", exact: true })).toBeEnabled();
  for (const code of ["MODULE:COSC", "MODULE:PMAT", "MODULE:STAT"]) await expect(page.getByRole("combobox", { name: "Degree / module group", exact: true }).locator(`option[value="${code}"]`)).toHaveText(/not a degree/);
  await page.getByRole("button", { name: "List", exact: true }).click();
  const search = page.getByPlaceholder("Search module, lecturer, room...");
  await search.fill("unmatched-migration-search");
  await expect(page.locator("article")).toHaveCount(0);
  await search.fill("");
});

test("real simulation creates, moves, checks conflicts and undoes without changing references", async ({ page, request }) => {
  const before = await (await request.get("/platform-api/reference-sessions")).json();
  expect(before.length).toBeGreaterThan(0);
  const name = `Migration verification ${Date.now()}`;
  let scenarioId = "";
  try {
    await page.goto("/simulations");
    await page.getByTitle("New scenario", { exact: true }).click();
    await page.getByLabel("Scenario name", { exact: true }).fill(name);
    const created = page.waitForResponse(reply => reply.request().method() === "POST" && new URL(reply.url()).pathname === "/platform-api/simulations");
    await page.getByRole("button", { name: "Create Scenario", exact: true }).click();
    const response = await created;
    expect(response.status()).toBe(201);
    scenarioId = (await response.json()).id;
    await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
    await expect(page.getByRole("combobox", { name: "Select lecture", exact: true })).toBeEnabled();
    await page.getByLabel("Room Code", { exact: true }).fill("MIGRATION-TEST-ROOM");
    const saved = page.waitForResponse(reply => reply.request().method() === "POST" && new URL(reply.url()).pathname.endsWith("/moves"));
    await page.getByRole("button", { name: "Save Simulated Move", exact: true }).click();
    expect((await saved).ok()).toBe(true);
    await expect(page.getByRole("button", { name: "Undo Move", exact: true })).toBeVisible();
    const conflicts = await request.get(`/platform-api/simulations/${scenarioId}/conflicts`);
    expect(conflicts.ok()).toBe(true);
    expect(Array.isArray((await conflicts.json()).roomConflicts)).toBe(true);
    await page.getByRole("button", { name: "Undo Move", exact: true }).click();
    await expect(page.getByRole("button", { name: "Undo Move", exact: true })).toHaveCount(0);
    const after = await (await request.get("/platform-api/reference-sessions")).json();
    expect(after).toEqual(before);
  } finally {
    if (scenarioId) expect((await request.delete(`/platform-api/simulations/${scenarioId}`)).status()).toBe(204);
  }
});

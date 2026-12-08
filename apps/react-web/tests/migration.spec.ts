import { test, expect } from "@playwright/test";

const routes = ["/", "/degree-timetables", "/facilities", "/simulations", "/allocation", "/allocation/compare", "/allocation/analytics"];
for (const route of routes) {
  test(`direct navigation and refresh render ${route}`, async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const response = await page.goto(route);
    expect(response?.status()).toBe(200);
    await expect(page.locator("h1")).toBeVisible();
    await page.reload();
    await expect(page.locator("h1")).toBeVisible();
    expect(errors).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  });
}

test("Facilities keeps directory search, validation, registration, edit and delete", async ({ page }) => {
  await page.goto("/facilities");
  await page.getByLabel("Search rooms").fill("303");
  await expect(page.getByRole("button", { name: /View details for/ })).toHaveCount(2);
  await page.getByRole("button", { name: "+ Register Room", exact: true }).click();
  const form = page.getByRole("dialog", { name: "Register Room", exact: true });
  await form.getByLabel("Room code", { exact: true }).fill("MIGRATION-TEST");
  await form.getByLabel("Room name", { exact: true }).fill("Migration test room");
  await form.getByLabel("Building", { exact: true }).fill("Test building");
  await form.getByLabel("Seating capacity (if confirmed)").fill("-1");
  await form.getByRole("button", { name: "Register Room", exact: true }).click();
  await expect(form).toBeVisible();
  await form.getByLabel("Seating capacity (if confirmed)").fill("");
  await form.getByRole("button", { name: "Register Room", exact: true }).click();
  await expect(form).not.toBeVisible();
  await page.getByRole("button", { name: "View details for MIGRATION-TEST", exact: true }).click();
  const details = page.getByRole("dialog").filter({ has: page.getByRole("heading", { name: "Migration test room", exact: true }) });
  await expect(details).toContainText("Unknown");
  await details.getByRole("button", { name: "Edit", exact: true }).click();
  const edit = page.getByRole("dialog", { name: "Edit Room", exact: true });
  await edit.getByLabel("Room name", { exact: true }).fill("Updated migration room");
  await edit.getByRole("button", { name: "Save changes", exact: true }).click();
  await page.getByRole("button", { name: "View details for MIGRATION-TEST", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Updated migration room", exact: true })).toBeVisible();
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page.getByRole("button", { name: "View details for MIGRATION-TEST", exact: true })).toHaveCount(0);
});

test("a failed Platform request leaves navigation and Facilities usable", async ({ page }) => {
  await page.route("**/platform-api/**", route => route.fulfill({ status: 503, json: { message: "Platform unavailable for this test" } }));
  await page.goto("/");
  await expect(page.locator(".error")).toBeVisible();
  await page.getByRole("link", { name: "Facilities", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Find the right space." })).toBeVisible();
  await expect(page.getByRole("button", { name: /View details for/ })).toHaveCount(15);
});

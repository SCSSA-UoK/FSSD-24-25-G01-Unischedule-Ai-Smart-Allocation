import { defineConfig } from "@playwright/test";
import base from "./playwright.config";

// Facilities browser checks mock their APIs and do not need Allocation or Atlas.
export default defineConfig({
  ...base,
  use: { ...base.use, baseURL: process.env.FACILITIES_BROWSER_TEST_URL || "http://127.0.0.1:3302" },
  webServer: [],
});

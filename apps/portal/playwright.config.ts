import { defineConfig } from "@playwright/test";

/** End-to-end tests: every role in its own browser, against the local portal (3000) and API (8000), or Cloudflare staging via E2E_* addresses. */
export default defineConfig({
  testDir: "./e2e",
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [["list"], ["html", { outputFolder: "e2e-report", open: "never" }]],
  use: { baseURL: process.env.E2E_WORKSPACE_URL ?? "http://localhost:3000", screenshot: "on", trace: "retain-on-failure", viewport: { width: 1280, height: 800 } },
  outputDir: "e2e-results",
});

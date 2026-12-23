// Playwright config for record-detail-layout/e2e. Boots the minimal
// build-server (see e2e/build-server.ts) — a real browser + real React
// bundle against a MockDispatcher, no full Kumiko stack. Pattern copied
// from samples/recipes/writeform-section/e2e/playwright.config.ts.
//
// Port 4190: see the build-server.ts comment for the port allocation
// overview of the other samples/apps ports.
//
// Config lives IN e2e/ itself — Playwright's webServer.command runs by
// default with cwd = the config's directory, i.e. relative to e2e/ itself
// (not to the package root). testDir therefore stays "." instead of
// "./e2e", and webServer.command calls build-server.ts without an "e2e/"
// prefix.

import { defineConfig, devices } from "@playwright/test";

// The padding-parity spec only captures screenshots for manual review (no
// regression assertions), so it stays out of regular runs and costs no runner
// minutes unless this flag is set.
const WITH_PARITY_SCREENSHOTS = !!process.env["PADDING_PARITY_SCREENSHOTS"];

const PORT = 4190;
const BASE_URL = `http://localhost:${PORT}`;

export default defineConfig({
  testDir: ".",
  testIgnore: ["**/fixtures/**", "build-server.ts"],
  fullyParallel: false,
  forbidOnly: !!process.env["CI"],
  retries: 0,
  workers: 1,
  reporter: [["list"]],
  timeout: 15_000,
  expect: { timeout: 3_000 },

  use: {
    baseURL: BASE_URL,
    trace: process.env["CI"] ? "off" : "retain-on-failure",
    screenshot: "only-on-failure",
    actionTimeout: 5_000,
    navigationTimeout: 10_000,
  },

  projects: [
    {
      name: "chromium",
      testIgnore: /(phone-viewport|padding-parity-screenshots|board-screenshots)\.spec\.ts$/,
      use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } },
    },
    // Desktop copy of padding-parity-screenshots.spec.ts, distinct from the
    // "chromium" project above (that one ignores it) so the screenshot spec
    // gets its own explicit project name instead of hiding in "chromium"'s
    // catch-all — matches the phone project's split for the same reason.
    ...(WITH_PARITY_SCREENSHOTS
      ? [
          {
            name: "chromium-desktop-screenshots",
            testMatch: /(padding-parity-screenshots|board-screenshots)\.spec\.ts$/,
            use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } },
          },
        ]
      : []),
    // Phone viewport (fw#3234): the tab strip must stay within the panel
    // width — no horizontal document scroll — down to a narrow phone frame.
    // Plain Desktop Chrome with an iPhone-sized viewport, not the "iPhone
    // 13" device preset (isMobile/hasTouch touch emulation is flaky in this
    // sandbox's headless chromium) — width is what fw#3234 cares about.
    {
      name: "chromium-phone",
      testMatch: WITH_PARITY_SCREENSHOTS
        ? /(phone-viewport|padding-parity-screenshots|board-screenshots)\.spec\.ts$/
        : /phone-viewport\.spec\.ts$/,
      use: { ...devices["Desktop Chrome"], viewport: { width: 390, height: 844 } },
    },
  ],

  webServer: {
    command: "bun build-server.ts",
    url: BASE_URL,
    env: { PORT: String(PORT) },
    reuseExistingServer: !process.env["CI"],
    timeout: 30_000,
    stdout: "pipe",
    stderr: "pipe",
  },
});

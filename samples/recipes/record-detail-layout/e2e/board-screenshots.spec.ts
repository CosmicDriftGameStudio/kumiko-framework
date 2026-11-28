// Manual visual evidence for the board blocks (dashboard, work queue, case file), desktop and
// phone via the screenshot projects in playwright.config.ts (PADDING_PARITY_SCREENSHOTS=1).
// Captures only; the behaviour is asserted in work-queue.spec.ts.

import { expect, boundaryGuardedTest as test } from "@cosmicdrift/kumiko-testing/e2e";
import type { Page } from "@playwright/test";

const PHONE_FULL_HEIGHT = 2600;
const FILTER_FACET = "facet-__namedFilter";

// Phones keep the facets behind a "Filters" button.
async function openFilterSelect(page: Page): Promise<void> {
  const facet = page.getByTestId(FILTER_FACET);
  if (!(await facet.isVisible())) await page.getByRole("button", { name: "Filters" }).click();
  await facet.click();
}

test("board: today dashboard", async ({ page }, testInfo) => {
  await page.goto("/today");
  await expect(page.getByText("Inbox")).toBeVisible();
  await expect(page.getByText("Send payment reminder").first()).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("today.png"), fullPage: true });
});

test("board: orders list in its states", async ({ page }, testInfo) => {
  await page.goto("/orders");
  await expect(page.getByText("SO-10483")).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("orders.png"), fullPage: true });

  await openFilterSelect(page);
  await page.screenshot({ path: testInfo.outputPath("orders-select-open.png"), fullPage: true });
  await page.getByTestId(`${FILTER_FACET}-action-needed`).click();
  await expect(page.getByText("SO-10483")).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath("orders-filtered.png"), fullPage: true });

  // The reason sits behind its toggle in the table; the phone cards leave it out.
  const reasonToggle = page.locator("[data-hint-reason-toggle]").first();
  if (await reasonToggle.isVisible()) {
    await reasonToggle.click();
    await expect(page.locator("[data-hint-reason]").first()).toBeVisible();
  }
  await page.screenshot({ path: testInfo.outputPath("orders-reason-open.png"), fullPage: true });

  await openFilterSelect(page);
  await page.getByTestId(`${FILTER_FACET}-reminder-due`).click();
  await expect(page.getByTestId("render-list-empty-reset-filter")).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("orders-empty.png"), fullPage: true });
});

test("board: order detail with a step reason open", async ({ page }, testInfo) => {
  await page.goto("/order-detail/o1?guidance=1");
  await expect(page.getByTestId("render-edit-form")).toBeVisible();
  await page.getByRole("button", { name: /why/i }).first().click();
  // The shell scrolls inside <main>, so fullPage alone would cut a phone capture at the viewport.
  const viewport = page.viewportSize();
  if (viewport !== null && viewport.width < 768) {
    await page.setViewportSize({ width: viewport.width, height: PHONE_FULL_HEIGHT });
  }
  await page.screenshot({ path: testInfo.outputPath("order-detail.png"), fullPage: true });
});

test("detail: payments tab chart with its credit-limit line", async ({ page }, testInfo) => {
  // The shell scrolls inside <main>, so a taller viewport is what shows the whole chart.
  await page.setViewportSize({ width: 1440, height: 1400 });
  await page.goto("/?tab=payments");
  await expect(page.getByTestId("chart-section")).toBeVisible();
  await expect(page.locator("[data-reference-label]")).toHaveText("Credit limit");
  await page.screenshot({ path: testInfo.outputPath("payments-chart.png"), fullPage: true });
});

test("detail: copy button on the order number, before and after the click", async ({
  page,
  context,
}, testInfo) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/?tab=details");
  const copyButton = page.getByTestId("field-copy-orderNumber");
  await expect(copyButton).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("details-copy-before.png"), fullPage: true });
  await copyButton.click();
  await expect(page.getByText("Copied").first()).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("details-copy-after.png"), fullPage: true });
});

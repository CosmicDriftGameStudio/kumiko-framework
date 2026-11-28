// Manual visual evidence for the select-option cards (hint, aside, disabled option). Captures only;
// the behaviour is asserted in writeform-parity.spec.ts. Runs only with PADDING_PARITY_SCREENSHOTS=1.

import { expect, boundaryGuardedTest as test } from "@cosmicdrift/kumiko-testing/e2e";

test("plan cards: aside price, disabled Enterprise with its hint", async ({ page }, testInfo) => {
  await page.goto("/");
  const triage = page.getByTestId("triage-screen");
  await expect(triage.getByRole("radiogroup", { name: "Plan" })).toBeVisible();
  await triage.scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath("plan-cards.png"), fullPage: true });
  await triage.getByRole("radio", { name: /Pro/ }).click();
  await triage.screenshot({ path: testInfo.outputPath("plan-cards-pro-chosen.png") });
});

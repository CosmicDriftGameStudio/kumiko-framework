// Manual visual evidence for the list blocks (disabledReason, typeToConfirm, trash chip). Captures
// only. Runs only with PADDING_PARITY_SCREENSHOTS=1.

import { expect, boundaryGuardedTest as test } from "@cosmicdrift/kumiko-testing/e2e";

test("list: blocked row with its reason, type-to-confirm dialog, trash view", async ({
  page,
}, testInfo) => {
  await page.goto("/");
  await expect(page.getByText("Update supplier contract")).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("list-default.png"), fullPage: true });

  // Row menu of the blocked task: the locked Delete entry carries the reason.
  const blockedRow = page.getByRole("row").filter({ hasText: "Update supplier contract" });
  await blockedRow
    .getByRole("button", { name: /more|actions|menu/i })
    .first()
    .click();
  await page.screenshot({ path: testInfo.outputPath("list-blocked-menu.png"), fullPage: true });
  await page.keyboard.press("Escape");

  const openRow = page.getByRole("row").filter({ hasText: "Quarterly VAT filing" });
  await openRow
    .getByRole("button", { name: /more|actions|menu/i })
    .first()
    .click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("confirm-empty.png"), fullPage: true });
  await page.getByRole("dialog").getByRole("textbox").fill("Quarterly VAT filing");
  await page.screenshot({ path: testInfo.outputPath("confirm-typed.png"), fullPage: true });
  await page.keyboard.press("Escape");

  const trashChip = page.getByRole("button", { name: /Trash/ });
  await trashChip.click();
  await expect(page.getByText("Old expense report")).toBeVisible();
  await expect(trashChip).toHaveAttribute("aria-pressed", "true");
  // animations: "disabled" jumps the chip colour transition to its end state.
  await page.screenshot({
    path: testInfo.outputPath("trash-view.png"),
    fullPage: true,
    animations: "disabled",
  });
});

// The list blocks in a real browser: disabledReason, typeToConfirm, trash chip with the
// server's period. With PADDING_PARITY_SCREENSHOTS=1 it also captures each state for review.

import { expect, boundaryGuardedTest as test } from "@cosmicdrift/kumiko-testing/e2e";
import type { Page, TestInfo } from "@playwright/test";

const WITH_SCREENSHOTS = !!process.env["PADDING_PARITY_SCREENSHOTS"];

async function capture(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  if (!WITH_SCREENSHOTS) return;
  // animations: "disabled" jumps the chip colour transition to its end state.
  await page.screenshot({
    path: testInfo.outputPath(name),
    fullPage: true,
    animations: "disabled",
  });
}

test("list: blocked row with its reason, type-to-confirm dialog, trash view", async ({
  page,
}, testInfo) => {
  await page.goto("/");
  await expect(page.getByText("Update supplier contract")).toBeVisible();
  await expect(page.locator("[data-concealed]").first()).toBeVisible();
  await capture(page, testInfo, "list-default.png");

  // Row menu of the blocked task: the locked Delete entry carries the reason.
  const blockedRow = page.getByRole("row").filter({ hasText: "Update supplier contract" });
  await blockedRow
    .getByRole("button", { name: /more|actions|menu/i })
    .first()
    .click();
  await expect(page.getByRole("menuitem", { name: "Delete" })).toBeDisabled();
  await capture(page, testInfo, "list-blocked-menu.png");
  await page.keyboard.press("Escape");

  const openRow = page.getByRole("row").filter({ hasText: "Quarterly VAT filing" });
  await openRow
    .getByRole("button", { name: /more|actions|menu/i })
    .first()
    .click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText('Delete "Quarterly VAT filing"?', { exact: true })).toBeVisible();
  const confirmButton = dialog.getByRole("button", { name: /delete|confirm/i }).last();
  await expect(confirmButton).toBeDisabled();
  await capture(page, testInfo, "confirm-empty.png");
  await dialog.getByRole("textbox").fill("Quarterly VAT filing");
  await expect(confirmButton).toBeEnabled();
  await capture(page, testInfo, "confirm-typed.png");
  await page.keyboard.press("Escape");

  const trashChip = page.getByRole("button", { name: /Trash/ });
  await trashChip.click();
  await expect(page.getByText("Old expense report")).toBeVisible();
  await expect(trashChip).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("Permanently deleted after 14 days")).toBeVisible();
  await capture(page, testInfo, "trash-view.png");
});

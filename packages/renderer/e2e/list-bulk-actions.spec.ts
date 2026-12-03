// Bulk actions on an entityList in a real browser: row checkboxes, the selection bar, one write per row,
// the result banner, the form action, Space selection and the phone cards. Failure and cancel states are DOM tests.

import { expect, boundaryGuardedTest as test } from "@cosmicdrift/kumiko-testing/e2e";
import type { Page } from "@playwright/test";

const SEED = {
  task: [
    { id: "task-1", title: "Write the quarterly report", owner: "Anna" },
    { id: "task-2", title: "File taxes", owner: "Ben" },
    { id: "task-3", title: "Plan the offsite", owner: "Cleo" },
    { id: "task-4", title: "Renew the lease", owner: "Dana" },
    { id: "task-5", title: "Order new laptops", owner: "Emil" },
    { id: "task-6", title: "Close the old account", owner: "Fay", archived: true },
  ],
};

async function openBulkList(page: Page): Promise<void> {
  await page.addInitScript(
    ({ seed }) => {
      const target: Window & { __E2E_SEED__?: unknown; __E2E_IDENTITY__?: unknown } = window;
      target.__E2E_SEED__ = seed;
      target.__E2E_IDENTITY__ = { id: "anna", tenantId: "tenant-1" };
    },
    { seed: SEED },
  );
  await page.goto("/task-bulk");
  await expect(page.getByText("Write the quarterly report")).toBeVisible();
}

function writeLog(page: Page): Promise<readonly string[]> {
  return page.evaluate(() => {
    const source: Window & { __E2E_WRITE_LOG__?: readonly string[] } = window;
    return [...(source.__E2E_WRITE_LOG__ ?? [])];
  });
}

async function select(page: Page, ...taskIds: readonly string[]): Promise<void> {
  for (const id of taskIds) await page.getByTestId(`row-${id}-select`).click();
}

function selectBox(page: Page, taskId: string) {
  return page.getByTestId(`row-${taskId}-select`);
}

test.describe("list bulk actions", () => {
  test.use({ viewport: { width: 1100, height: 800 } });

  test("archiving three selected rows writes each once, reports 3 and reloads the list", async ({
    page,
  }, testInfo) => {
    await openBulkList(page);
    await select(page, "task-1", "task-2", "task-3");
    await expect(page.getByTestId("bulk-selected-count")).toHaveText("3 selected");
    await expect(page).toHaveURL(/task-bulk/);
    await page.screenshot({ path: testInfo.outputPath("bulk-selection-bar.png") });

    await page.getByTestId("bulk-action-archive").click();
    await expect(page.getByTestId("bulk-result-succeeded")).toHaveText("Succeeded: 3");
    expect(await writeLog(page)).toEqual(["archive:task-1", "archive:task-2", "archive:task-3"]);
    await expect(selectBox(page, "task-1")).toHaveAttribute("data-state", "unchecked");

    // The reloaded rows carry archived: true, so the row action's `visible` hides the button for them.
    await select(page, "task-1");
    await expect(page.getByText("No action applies to the selected rows.")).toBeVisible();
    await expect(page.getByTestId("bulk-action-archive")).toHaveCount(0);
    expect(await writeLog(page)).toHaveLength(3);
  });

  test("a form action opens one form for the whole selection and writes once", async ({
    page,
  }, testInfo) => {
    await openBulkList(page);
    await select(page, "task-1", "task-3", "task-4");
    await page.getByTestId("bulk-action-reassign").click();

    await expect(page).toHaveURL(/task-reassign/);
    await expect(page.getByTestId("kumiko-edit-taskIds-count")).toHaveText("3 selected");
    await page.screenshot({ path: testInfo.outputPath("bulk-form.png") });

    await page.locator("#kumiko-edit-owner").fill("Gina");
    await page.getByTestId("render-edit-submit").click();

    await expect(page).toHaveURL(/task-bulk/);
    expect(await writeLog(page)).toEqual(["reassign:task-1,task-3,task-4"]);
  });

  test("Space selects the focused row", async ({ page }) => {
    await openBulkList(page);
    await page.getByTestId("row-task-2").focus();
    await page.keyboard.press("Space");
    await expect(selectBox(page, "task-2")).toHaveAttribute("data-state", "checked");
    await expect(page.getByTestId("bulk-selected-count")).toHaveText("1 selected");
    await expect(page).toHaveURL(/task-bulk/);
  });
});

test.describe("list bulk actions on a phone", () => {
  test.use({ viewport: { width: 390, height: 800 } });

  test("every card carries a checkbox that selects the row without opening it", async ({
    page,
  }, testInfo) => {
    await openBulkList(page);
    await expect(page.getByTestId("render-list-table-cards")).toBeVisible();
    await select(page, "task-1", "task-3");
    await expect(page.getByTestId("bulk-selected-count")).toHaveText("2 selected");
    await expect(page).toHaveURL(/task-bulk/);
    await page.screenshot({ path: testInfo.outputPath("bulk-card-layout.png") });
  });
});

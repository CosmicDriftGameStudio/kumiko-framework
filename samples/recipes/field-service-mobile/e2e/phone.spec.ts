// @runtime test
// The phone (390 x 844): start page in one column, jobs as cards, the assistant's chips and
// slash list, and the "New" sheet turning a note into a plan for the open job.

import { apiQuery, expect, test } from "@cosmicdrift/kumiko-testing/e2e";
import { Qn } from "../src/constants.ts";
import {
  openAssistant,
  PLAN_APPROVE_SELECTOR,
  PLAN_LAST_STEP_INDEX,
  PLAN_STEP_CHECK_SELECTOR,
  scriptSiteReportPlan,
  sendPrompt,
  signInAndSeed,
  TENANT_OPTIONS,
} from "./_helpers/field-service.ts";
import { expectNoHorizontalScroll, openOrderFile } from "./_helpers/phone.ts";

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

let seeded: Awaited<ReturnType<typeof signInAndSeed>>;

test.beforeEach(async ({ page, seedTenant }) => {
  seeded = await signInAndSeed(page, await seedTenant(TENANT_OPTIONS));
});

const openFile = async (
  page: Parameters<typeof openOrderFile>[0],
  number: string,
): Promise<string> => {
  const order = await seeded.order(number);
  await openOrderFile(page, order);
  return order.id;
};

test("the start page uses one column", async ({ page }) => {
  await page.goto("/");
  const panelIds = ["briefing", "now"];
  for (const panelId of panelIds) {
    await expect(page.getByTestId(`dashboard-panel-${panelId}`)).toBeVisible();
  }
  await expect(
    page.getByTestId("dashboard-panel-now").getByText("Nordlicht Cold Storage"),
  ).toBeVisible();
  const boxes = await page.evaluate(
    (ids) =>
      ids.map((id) => {
        const box = document
          .querySelector(`[data-testid="dashboard-panel-${id}"]`)
          ?.getBoundingClientRect();
        return { left: Math.round(box?.left ?? -1), top: box?.top ?? -1 };
      }),
    panelIds,
  );
  const lefts = boxes.map((box) => box.left);
  expect(new Set(lefts).size, `all panels share a left edge: ${lefts}`).toBe(1);
  const tops = boxes.map((box) => box.top);
  expect(tops, "the briefing leads the page").toEqual(tops.toSorted((a, b) => a - b));
  await expectNoHorizontalScroll(page);
});

test("the job list shows cards", async ({ page }) => {
  await page.goto("/main/work-orders");
  await expect(page.getByTestId(/^card-meta-/).first()).toBeVisible();
  await expectNoHorizontalScroll(page);
});

test("the assistant offers chips on an open job", async ({ page }) => {
  await openFile(page, "WO-2046");
  await openAssistant(page, { focused: true });
  await expect(page.getByTestId("ai-agent-suggestion-0")).toBeVisible();
  await expectNoHorizontalScroll(page);
});

test("a slash in the assistant lists the shortcuts and one opens a screen", async ({ page }) => {
  await page.goto("/");
  await openAssistant(page, { focused: false });
  await page.getByTestId("ai-agent-layer").getByRole("textbox").fill("/");
  await expect(page.getByTestId("ai-agent-slash-commands")).toBeVisible();
  await page.getByTestId("ai-agent-slash-command-jobs").click();
  await expect(page).toHaveURL(/work-orders/);
});

test("a typed note becomes a plan and a partial approval creates only the chosen steps", async ({
  page,
}) => {
  const orderId = await openFile(page, "WO-2046");
  await scriptSiteReportPlan(seeded.tenant, orderId, false);
  await page.getByTestId("new-entry-button").click();
  await page.getByTestId("new-entry-write").click();
  await expect(page.getByTestId("new-entry-reference")).toContainText("WO-2046");
  await page
    .locator("#new-entry-text")
    .fill("Seal replaced, the spare pump needs a gasket, tell the customer.");
  await page.getByTestId("new-entry-submit").click();
  await expect(page.getByTestId("new-entry-sheet")).toBeHidden();
  const stepChecks = page.locator(PLAN_STEP_CHECK_SELECTOR);
  await expect(stepChecks).toHaveCount(3);
  await stepChecks.nth(PLAN_LAST_STEP_INDEX).click();
  await page.locator(PLAN_APPROVE_SELECTOR).click();
  const onOrder = { filters: [{ field: "workOrderId", op: "eq", value: orderId }] };
  await expect
    .poll(async () => JSON.stringify(await apiQuery(page.request, Qn.partOrderList, onOrder)))
    .toContain("Gasket for pump P-12");
  expect(JSON.stringify(await apiQuery(page.request, Qn.fieldNoteList, onOrder))).toContain(
    "Pump seal replaced",
  );
  expect(
    JSON.stringify(await apiQuery(page.request, Qn.customerNoticeList, onOrder)),
  ).not.toContain("The pump runs again");
});

test("sending a prompt keeps the page inside the viewport", async ({ page }) => {
  await page.goto("/");
  await openAssistant(page, { focused: false });
  await sendPrompt(page, "Hello");
  await expectNoHorizontalScroll(page);
});

const notesOn = async (page: Parameters<typeof openOrderFile>[0], orderId: string) =>
  JSON.stringify(
    await apiQuery(page.request, Qn.fieldNoteList, {
      filters: [{ field: "workOrderId", op: "eq", value: orderId }],
    }),
  );

test("a photo whose upload failed stays in the sheet and can be sent again", async ({ page }) => {
  const orderId = await openFile(page, "WO-2046");
  let uploadsToFail = 1;
  await page.route("**/api/files", async (route) => {
    if (uploadsToFail-- > 0) await route.abort();
    else await route.continue();
  });
  await page.getByTestId("new-entry-button").click();
  await page.getByTestId("new-entry-photo").click();
  await page.getByTestId("ai-agent-camera-shoot").click();
  await page.getByTestId("ai-agent-camera-use").click();
  await expect(page.getByTestId("new-entry-error")).toBeVisible();
  await page.getByTestId("new-entry-photo-retry").click();
  await expect(page.getByTestId("new-entry-sheet")).toBeHidden();
  await expect.poll(() => notesOn(page, orderId)).toContain("Photo from site");
});

test("a note typed while the job and the assistant are unknown is saved on the job", async ({
  page,
}) => {
  const order = await seeded.order("WO-2046");
  await page.route("**/api/query", async (route) => {
    const body = route.request().postData() ?? "";
    const unanswered = [Qn.workOrderFile, "capability-availability"];
    if (unanswered.some((qn) => body.includes(qn))) await route.abort();
    else await route.continue();
  });
  await page.goto(`/main/work-order-file/${order.id}`);
  await page.getByTestId("new-entry-button").click();
  await page.getByTestId("new-entry-write").click();
  await page.locator("#new-entry-text").fill("Gasket is missing.");
  await page.getByTestId("new-entry-submit").click();
  await expect(page.getByTestId("new-entry-sheet")).toBeHidden();
  await expect.poll(() => notesOn(page, order.id)).toContain("Gasket is missing.");
});

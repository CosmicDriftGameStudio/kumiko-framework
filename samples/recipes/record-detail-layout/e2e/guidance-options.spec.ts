import { expect, boundaryGuardedTest as test } from "@cosmicdrift/kumiko-testing/e2e";

test("record-detail-layout — tab badge and the visible lock reason of a step action", async ({
  page,
}) => {
  await page.goto("/?guidance=1");
  await expect(page.getByTestId("kumiko-screen-projection-detail-tabs-attach-badge")).toHaveText(
    "New",
  );
  await expect(
    page.getByTestId("render-edit-action-remind-step-disabled-reason").first(),
  ).toHaveText("Finish the earlier steps first");
});

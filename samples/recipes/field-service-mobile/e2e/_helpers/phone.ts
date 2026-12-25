// @runtime test
import { expect } from "@cosmicdrift/kumiko-testing/e2e";
import type { Page } from "@playwright/test";

export async function expectNoHorizontalScroll(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => {
    const root = document.scrollingElement ?? document.documentElement;
    return root.scrollWidth - window.innerWidth;
  });
  expect(overflow, "the page does not scroll sideways").toBeLessThanOrEqual(0);
}

export async function openOrderFile(page: Page, order: { id: string }): Promise<void> {
  await page.goto(`/main/work-order-file/${order.id}`);
  await expect(page.getByTestId("mobile-top-bar")).toBeVisible();
}

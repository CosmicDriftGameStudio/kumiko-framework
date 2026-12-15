// @runtime test
import { expect, boundaryGuardedTest as test } from "@cosmicdrift/kumiko-testing/e2e";
import { loginAsAdmin } from "./_helpers/login";

test.use({ viewport: { width: 390, height: 500 } });

test("a form longer than the window scrolls inside its own surface and never stretches the document", async ({
  page,
}) => {
  await loginAsAdmin(page);
  await page.goto("/vehicle-edit");
  const surface = page.getByTestId("render-edit-form-scroll");
  await expect(surface).toBeVisible();
  const formOverflow = await surface.evaluate((el) => el.scrollHeight - el.clientHeight);
  expect(formOverflow).toBeGreaterThan(0);

  const documentOverflow = await page.evaluate(
    () => document.documentElement.scrollHeight - window.innerHeight,
  );
  expect(documentOverflow).toBe(0);
});

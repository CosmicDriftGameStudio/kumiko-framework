// @runtime test
// The login page of an app with passkeys mounted must load cleanly: passkey autofill is
// best-effort, so a browser without an authenticator must not show an error banner.

import { clearSession, E2E_TIMEOUT_MS, expect, test } from "@cosmicdrift/kumiko-testing/e2e";

test("login page shows the form without a passkey error banner", async ({ page }) => {
  await clearSession(page);
  await page.goto("/");

  await expect(page.getByLabel("Email")).toBeVisible({ timeout: E2E_TIMEOUT_MS.navigation });
  await expect(page.getByRole("button", { name: "Sign in", exact: true })).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
});

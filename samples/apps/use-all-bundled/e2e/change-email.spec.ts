// @runtime test
// Changing the own email address as a person sees it: the form asks for the new address only, and
// the usual sign-in opens over it when the last one is older than five minutes.

import { E2E_TIMEOUT_MS, expect, test } from "@cosmicdrift/kumiko-testing/e2e";
import type { Page } from "@playwright/test";
import { ageSignIn } from "./_helpers/age-sign-in";

const CHANGED = "Email changed. Please confirm your new address.";

async function changeEmail(page: Page, newEmail: string): Promise<void> {
  const section = page.getByTestId("profile-email");
  await expect(section).toBeVisible({ timeout: E2E_TIMEOUT_MS.navigation });
  await expect(section.locator('input[type="password"]')).toHaveCount(0);
  await section.getByLabel("New email").fill(newEmail);
  await section.getByRole("button", { name: "Change email" }).click();
}

test("right after signing in the address changes without another question", async ({
  page,
  seedTenant,
}) => {
  const tenant = await seedTenant();
  await tenant.loginAs(page, tenant.admin);
  await page.goto("/tenant-admin/profile");
  const newEmail = `new-${tenant.admin.email}`;
  await changeEmail(page, newEmail);
  await expect(page.getByText(CHANGED)).toBeVisible();
  await expect(page.getByTestId("profile-email-current")).toContainText(newEmail);
});

test("a mistyped address can be corrected later without reloading the page", async ({
  page,
  seedTenant,
}) => {
  const tenant = await seedTenant();
  await tenant.loginAs(page, tenant.admin);
  await page.goto("/tenant-admin/profile");
  const mistyped = `typo-${tenant.admin.email}`;
  await changeEmail(page, mistyped);
  await expect(page.getByTestId("profile-email-current")).toContainText(mistyped);
  await ageSignIn(page.context());

  const corrected = `right-${tenant.admin.email}`;
  await changeEmail(page, corrected);
  const confirmation = page.getByTestId("sign-in-confirmation");
  await expect(confirmation).toContainText(mistyped);
  await confirmation.getByLabel("Password").fill(tenant.admin.password);
  await confirmation.getByRole("button", { name: "Confirm" }).click();
  await expect(page.getByTestId("profile-email-current")).toContainText(corrected);
});

test("later the password is asked first; cancelling changes nothing", async ({
  page,
  seedTenant,
}) => {
  const tenant = await seedTenant();
  await tenant.loginAs(page, tenant.admin);
  await ageSignIn(page.context());
  await page.goto("/tenant-admin/profile");
  const newEmail = `new-${tenant.admin.email}`;
  const confirmation = page.getByTestId("sign-in-confirmation");

  await changeEmail(page, newEmail);
  await confirmation.getByRole("button", { name: "Close" }).click();
  await expect(confirmation).toHaveCount(0);
  await expect(page.getByTestId("profile-email-current")).toContainText(tenant.admin.email);
  await expect(page.getByText(CHANGED)).toHaveCount(0);
  await expect(page.getByTestId("profile-email").getByLabel("New email")).toHaveValue(newEmail);

  await changeEmail(page, newEmail);
  await confirmation.getByLabel("Password").fill(tenant.admin.password);
  await confirmation.getByRole("button", { name: "Confirm" }).click();
  await expect(page.getByText(CHANGED)).toBeVisible();
  await expect(page.getByTestId("profile-email-current")).toContainText(newEmail);
});

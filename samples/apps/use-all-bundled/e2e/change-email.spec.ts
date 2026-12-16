// @runtime test
// Changing the own email address as a person sees it: the form asks for the new address only, the
// usual sign-in opens over it when the last one is older than five minutes, and the new address
// applies once the link mailed to it is opened.

import {
  E2E_TIMEOUT_MS,
  expect,
  extractMailLink,
  mailCapture,
  test,
} from "@cosmicdrift/kumiko-testing/e2e";
import type { Page } from "@playwright/test";
import { ageSignIn } from "./_helpers/age-sign-in";

const SENT =
  "We sent an email to the new address. Click the link in it, then the new address applies.";

async function changeEmail(page: Page, newEmail: string): Promise<void> {
  const section = page.getByTestId("profile-email");
  await expect(section).toBeVisible({ timeout: E2E_TIMEOUT_MS.navigation });
  await expect(section.locator('input[type="password"]')).toHaveCount(0);
  await section.getByLabel("New email").fill(newEmail);
  await section.getByRole("button", { name: "Change email" }).click();
}

test("the new address applies after the click on the link in the mail", async ({
  page,
  request,
  seedTenant,
}) => {
  const tenant = await seedTenant();
  await tenant.loginAs(page, tenant.admin);
  await page.goto("/tenant-admin/profile");
  const newEmail = `new-${tenant.admin.email}`;
  await changeEmail(page, newEmail);
  await expect(page.getByText(SENT)).toBeVisible();
  await expect(page.getByTestId("profile-email-current")).toContainText(`: ${tenant.admin.email}`);

  const mail = await mailCapture(request, newEmail);
  const link = new URL(extractMailLink(mail, "/verify-email"));
  // Opened where nobody is signed in: the link alone changes nothing, the sign-in leads back to it.
  await page.context().clearCookies();
  await page.goto(`${link.pathname}${link.search}`);
  await page.getByRole("link", { name: "Sign in" }).click();
  await page.getByLabel("Email").fill(tenant.admin.email);
  await page.getByLabel("Password").fill(tenant.admin.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByText("Your new email address applies")).toBeVisible();

  await page.getByRole("link", { name: "Continue" }).click();
  await expect(page).not.toHaveURL(/login|verify-email/);
  await page.goto("/tenant-admin/profile");
  await expect(page.getByTestId("profile-email-current")).toContainText(newEmail);
});

test("later the password is asked first; cancelling sends nothing", async ({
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
  await expect(page.getByText(SENT)).toHaveCount(0);
  await expect(page.getByTestId("profile-email").getByLabel("New email")).toHaveValue(newEmail);

  await changeEmail(page, newEmail);
  await confirmation.getByLabel("Password").fill(tenant.admin.password);
  await confirmation.getByRole("button", { name: "Confirm" }).click();
  await expect(page.getByText(SENT)).toBeVisible();
});

// @runtime test
// The create-token form as a person sees it: no code field without a second factor, the app code
// once one is enrolled, and a token that is only minted with it.

import { base32Decode } from "@cosmicdrift/kumiko-bundled-features/auth-mfa";
import { currentTotpCode } from "@cosmicdrift/kumiko-bundled-features/auth-mfa/testing";
import { CSRF_COOKIE_NAME, E2E_TIMEOUT_MS, expect, test } from "@cosmicdrift/kumiko-testing/e2e";
import type { Page } from "@playwright/test";

async function write<T>(page: Page, type: string, payload: unknown): Promise<T> {
  const cookies = await page.context().cookies();
  const csrf = cookies.find((cookie) => cookie.name === CSRF_COOKIE_NAME)?.value ?? "";
  const res = await page.request.post("/api/write", {
    headers: { "X-CSRF-Token": csrf },
    data: { type, payload },
  });
  expect(res.ok(), `${type}: ${res.status()}`).toBe(true);
  return ((await res.json()) as { data: T }).data;
}

async function openForm(page: Page): Promise<void> {
  await page.goto("/tenant-admin/api-token-create");
  await expect(page.getByLabel("Valid for (days)")).toHaveValue("90", {
    timeout: E2E_TIMEOUT_MS.navigation,
  });
}

async function fillForm(page: Page, password: string): Promise<void> {
  await page.getByLabel("Name").fill("n8n weekly report");
  await page.getByLabel("Pages (read)").check();
  await page.getByLabel("Your password").fill(password);
}

test("without a second factor the form asks for the password only and mints a token", async ({
  page,
  seedTenant,
}) => {
  const tenant = await seedTenant();
  await tenant.loginAs(page, tenant.admin);
  await openForm(page);

  await expect(page.getByLabel("Code from your authenticator app")).toHaveCount(0);
  await expect(page.getByLabel("Code from the e-mail")).toHaveCount(0);

  const name = await page.getByLabel("Name").boundingBox();
  const scopes = await page.getByLabel("Pages (read)").boundingBox();
  expect(scopes?.y ?? 0).toBeGreaterThan((name?.y ?? 0) + (name?.height ?? 0));

  await fillForm(page, tenant.admin.password);
  await page.getByRole("button", { name: "Create token" }).click();
  await expect(page.getByTestId("kumiko-screen-secret-mint-reveal")).toContainText("kpat_");
});

test("with an authenticator app the form asks for the code and mints nothing without the right one", async ({
  page,
  seedTenant,
}) => {
  const tenant = await seedTenant();
  await tenant.loginAs(page, tenant.admin);
  const start = await write<{ setupToken: string; otpauthUri: string }>(
    page,
    "auth-mfa:write:enable-start",
    { accountLabel: tenant.admin.email },
  );
  const secret = base32Decode(
    new URLSearchParams(start.otpauthUri.split("?")[1]).get("secret") ?? "",
  );
  await write(page, "auth-mfa:write:enable-confirm", {
    setupToken: start.setupToken,
    code: currentTotpCode(secret),
  });

  await openForm(page);
  await fillForm(page, tenant.admin.password);
  const code = page.getByLabel("Code from your authenticator app");
  await code.fill("000000");
  await page.getByRole("button", { name: "Create token" }).click();
  await expect(page.getByRole("alert").first()).toBeVisible();
  await expect(page.getByTestId("kumiko-screen-secret-mint-reveal")).toHaveCount(0);

  // Enrolling used up the current code; the next one is already accepted.
  await code.fill(currentTotpCode(secret, Date.now() + 30_000));
  await page.getByRole("button", { name: "Create token" }).click();
  await expect(page.getByTestId("kumiko-screen-secret-mint-reveal")).toContainText("kpat_");
});

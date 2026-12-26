// @runtime test
// The create-token form as a person sees it: it never asks for a password or code itself. Right
// after signing in it saves at once; later the usual sign-in opens over the form (password, second
// factor or passkey, whichever the person signed in with) and the save continues by itself.

import { base32Decode } from "@cosmicdrift/kumiko-bundled-features/auth-mfa";
import { currentTotpCode } from "@cosmicdrift/kumiko-bundled-features/auth-mfa/testing";
import {
  CSRF_COOKIE_NAME,
  clearSession,
  E2E_TIMEOUT_MS,
  expect,
  test,
} from "@cosmicdrift/kumiko-testing/e2e";
import type { Page, Response } from "@playwright/test";
import { ageSignIn } from "./_helpers/age-sign-in";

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

function pagesRead(page: Page) {
  return page.getByRole("radiogroup", { name: "Pages" }).getByRole("radio", {
    name: "Read",
    exact: true,
  });
}

async function openAndFillForm(page: Page): Promise<void> {
  await page.goto("/tenant-admin/api-token-create");
  await expect(page.getByLabel("How long is it valid?")).toHaveValue("90", {
    timeout: E2E_TIMEOUT_MS.navigation,
  });
  await expect(page.locator('input[type="password"]')).toHaveCount(0);
  await page.getByLabel("Name").fill("n8n weekly report");
  await pagesRead(page).check();
}

async function save(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Create token" }).click();
}

function confirmation(page: Page) {
  return page.getByTestId("sign-in-confirmation");
}

function isPasskeySignIn(response: Response): boolean {
  return response.url().includes("/api/auth/passkey/login-verify") && response.ok();
}

async function expectToken(page: Page): Promise<void> {
  await expect(page.getByTestId("token-created-secret")).toContainText("kpat_");
  await expect(confirmation(page)).toHaveCount(0);
}

test("right after signing in the token is created without another question", async ({
  page,
  seedTenant,
}) => {
  const tenant = await seedTenant();
  await tenant.loginAs(page, tenant.admin);
  await openAndFillForm(page);
  await save(page);
  await expectToken(page);
});

test("later the password is asked on saving; cancelling keeps the input", async ({
  page,
  seedTenant,
}) => {
  const tenant = await seedTenant();
  await tenant.loginAs(page, tenant.admin);
  await ageSignIn(page.context());
  await openAndFillForm(page);

  await save(page);
  await confirmation(page).getByRole("button", { name: "Close" }).click();
  await expect(confirmation(page)).toHaveCount(0);
  await expect(page.getByTestId("token-created")).toHaveCount(0);
  await expect(page.getByLabel("Name")).toHaveValue("n8n weekly report");
  await expect(pagesRead(page)).toBeChecked();

  await save(page);
  const password = confirmation(page).getByLabel("Password");
  await expect(password).toBeFocused();
  await password.fill("not-the-password");
  await password.press("Enter");
  await expect(confirmation(page).getByRole("alert")).toBeVisible();
  await password.fill(tenant.admin.password);
  await password.press("Enter");
  await expectToken(page);
});

test("with an authenticator app the second factor follows the password", async ({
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
  await ageSignIn(page.context());
  await openAndFillForm(page);

  await save(page);
  await confirmation(page).getByLabel("Password").fill(tenant.admin.password);
  await confirmation(page).getByRole("button", { name: "Confirm" }).click();
  const code = confirmation(page).getByLabel("Code");
  await expect(code).toBeVisible();
  await expect(page.getByTestId("token-created")).toHaveCount(0);
  // Enrolling used up the current code; the next one is already accepted.
  await code.fill(currentTotpCode(secret, Date.now() + 30_000));
  await expectToken(page);
});

test("who signed in with a passkey only confirms with the passkey", async ({
  page,
  seedTenant,
}) => {
  const tenant = await seedTenant();
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      transport: "internal",
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
  await tenant.loginAs(page, tenant.admin);
  await page.goto("/");
  const { options } = await write<{ options: PublicKeyCredentialCreationOptionsJSON }>(
    page,
    "auth-passkey:write:register-options",
    {},
  );
  const response = await page.evaluate(async (json) => {
    const publicKey = PublicKeyCredential.parseCreationOptionsFromJSON(json);
    const credential = (await navigator.credentials.create({ publicKey })) as PublicKeyCredential;
    return credential.toJSON();
  }, options);
  await write(page, "auth-passkey:write:register-verify", {
    response,
    name: "Laptop",
    currentPassword: tenant.admin.password,
  });

  await clearSession(page);
  // The authenticator answers the passkey autofill of the login page by itself.
  const signedIn = page.waitForResponse(isPasskeySignIn);
  await page.goto("/");
  await signedIn;
  await expect(page.getByLabel("Email")).toHaveCount(0, { timeout: E2E_TIMEOUT_MS.navigation });
  await ageSignIn(page.context());
  await openAndFillForm(page);

  const confirmed = page.waitForResponse(isPasskeySignIn);
  await save(page);
  await confirmed;
  await expectToken(page);
});

// @runtime test
// Review gallery for the consent (checkout) and termination (§ 312k) flows:
// one screenshot per meaningful step, written to $SCREENSHOT_DIR as
// <flow>-<step>-<slug>.png. Every flow also asserts its behaviour, so the
// gallery cannot show a state the code does not reach.
//
// Real server, real dispatcher and jobs; the only fakes are the mock billing
// provider and the in-memory mail transport (see ./server.ts). The provider's
// webhook is posted by the spec, echoing the consent id the checkout URL
// carried, the way a real provider echoes its checkout metadata.

import { randomUUID } from "node:crypto";
import { wrapInLayout } from "@cosmicdrift/kumiko-bundled-features/page-render";
import {
  applyDefaultTheme,
  type CapturedMail,
  captureScreenshot,
  expect,
  mailCapture,
  pinEnglishLocale,
  syntheticClientIpFor,
  test,
} from "@cosmicdrift/kumiko-testing/e2e";
import type { APIRequestContext, Page } from "@playwright/test";
import {
  GALLERY_APEX_HOST,
  GALLERY_MOR_PROVIDER,
  GALLERY_OPERATOR_EMAIL,
  GALLERY_PLAN_PATH,
  GALLERY_PROVIDER,
} from "./gallery-constants";

const CONFIRMATION_SUBJECT = /Vertragsbestätigung/;
const DECLARANT_NAME = "Mara Beispiel";

function apexUrl(baseURL: string | undefined, path: string): string {
  if (baseURL === undefined) throw new Error("the Playwright config has no baseURL");
  const url = new URL(path, baseURL);
  url.hostname = GALLERY_APEX_HOST;
  return url.toString();
}

async function shot(page: Page, name: string): Promise<void> {
  await captureScreenshot(page, name, { fit: "content" });
}

// Renders a captured mail inside the same public-page layout the /legal pages
// use; the mail's own HTML document goes into an iframe so its <html>/<style>
// stay isolated from the frame.
async function shotMail(page: Page, name: string, mail: CapturedMail): Promise<void> {
  const frame = `<iframe title="mail" style="width:100%;height:760px;border:1px solid #d4d4d8;border-radius:6px;background:#fff" srcdoc="${mail.html
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")}"></iframe>`;
  const meta = `<p><strong>An:</strong> ${escapeText(mail.to)}<br><strong>Betreff:</strong> ${escapeText(mail.subject)}</p>`;
  await page.setContent(
    wrapInLayout({ title: "Mail-Vorschau", bodyHtml: `${meta}${frame}`, lang: "de" }),
  );
  await shot(page, name);
}

function escapeText(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

type WebhookEvent = {
  readonly tenantId: string;
  readonly tier: string;
  readonly providerCheckoutId?: string;
  readonly provider?: string;
};

type PostedSubscription = {
  readonly providerCustomerId: string;
  readonly providerSubscriptionId: string;
};

const PERIOD_END_ISO = "2027-01-15T00:00:00Z";

async function postSubscriptionEvent(
  request: APIRequestContext,
  body: Record<string, unknown>,
  provider: string = GALLERY_PROVIDER,
): Promise<void> {
  const response = await request.post(`/api/subscription/webhook/${provider}`, {
    headers: { "stripe-signature": "gallery" },
    data: { providerEventId: `evt_${randomUUID()}`, providerName: provider, ...body },
  });
  expect(response.status()).toBe(200);
}

async function postSubscriptionCreated(
  request: APIRequestContext,
  event: WebhookEvent,
): Promise<PostedSubscription> {
  const unique = randomUUID();
  const posted = {
    providerCustomerId: `cus_${unique}`,
    providerSubscriptionId: `sub_${unique}`,
  };
  await postSubscriptionEvent(
    request,
    {
      type: "subscription.created",
      tenantId: event.tenantId,
      ...(event.providerCheckoutId !== undefined && {
        providerCheckoutId: event.providerCheckoutId,
      }),
      ...posted,
      status: "active",
      tier: event.tier,
      currentPeriodEnd: PERIOD_END_ISO,
    },
    event.provider,
  );
  return posted;
}

// Mirrors what a real provider sends after a period-end cancellation.
async function postSubscriptionCancelScheduled(
  request: APIRequestContext,
  event: WebhookEvent & PostedSubscription,
): Promise<void> {
  await postSubscriptionEvent(request, {
    type: "subscription.updated",
    tenantId: event.tenantId,
    providerCustomerId: event.providerCustomerId,
    providerSubscriptionId: event.providerSubscriptionId,
    status: "active",
    tier: event.tier,
    currentPeriodEnd: PERIOD_END_ISO,
    cancelAt: PERIOD_END_ISO,
  });
}

async function openPlans(page: Page): Promise<void> {
  await page.goto(GALLERY_PLAN_PATH);
  await expect(page.getByRole("article", { name: "Starter", exact: true })).toBeVisible();
}

async function startCheckout(page: Page): Promise<void> {
  await page.getByRole("article", { name: "Starter", exact: true }).getByRole("button").click();
  await expect(page.getByTestId("checkout-consent-dialog")).toBeVisible();
}

async function tickBothConsents(page: Page): Promise<void> {
  await page.locator("#consent-early-performance").check();
  await page.locator("#consent-withdrawal-loss").check();
}

// Public pages bucket by client IP (5 per 10 minutes); a fresh key per test
// keeps reruns against a shared Redis out of an earlier run's bucket.
async function useOwnClientIp(page: Page): Promise<void> {
  await page.setExtraHTTPHeaders({ "x-forwarded-for": syntheticClientIpFor(randomUUID()) });
}

async function fillDeclaration(page: Page, email: string): Promise<void> {
  await page.locator('input[name="name"]').fill(DECLARANT_NAME);
  await page.locator('input[name="email"]').fill(email);
}

test.describe.configure({ mode: "serial" });

test("contact card de/en", async ({ page, seedTenant }) => {
  await seedTenant({ admin: { email: "contact-{tenantId}@gallery.example" } });
  const contactCard = page.getByRole("article", { name: "Enterprise", exact: true });

  await openPlans(page);
  await expect(contactCard).toContainText("Kontakt aufnehmen");
  await shot(page, "00-01-plans-contact-de");

  await pinEnglishLocale(page);
  await openPlans(page);
  await expect(contactCard).toContainText("Contact us");
  await shot(page, "00-02-plans-contact-en");
});

test("flows 1-3: checkout with consent, confirmation mail, account cancellation", async ({
  page,
  request,
  seedTenant,
}) => {
  const tenant = await seedTenant({ admin: { email: "buyer-{tenantId}@gallery.example" } });

  await openPlans(page);
  await expect(page.getByTestId("billing-plan-card-contact-cta")).toHaveAttribute(
    "href",
    "mailto:sales@gallery.example",
  );
  await shot(page, "01-01-plans-panel");

  await startCheckout(page);
  await expect(page.getByTestId("checkout-consent-order")).toBeDisabled();
  await shot(page, "01-02-consent-dialog-unchecked");

  await tickBothConsents(page);
  await expect(page.getByTestId("checkout-consent-order")).toBeEnabled();
  await shot(page, "01-03-consent-dialog-checked");

  await page.getByTestId("checkout-consent-order").click();
  await page.waitForURL(/providerCheckoutId=/);
  const providerCheckoutId = new URL(page.url()).searchParams.get("providerCheckoutId");
  expect(providerCheckoutId).not.toBeNull();
  const subscription = await postSubscriptionCreated(request, {
    tenantId: tenant.id,
    tier: "starter",
    ...(providerCheckoutId !== null && { providerCheckoutId }),
  });
  await openPlans(page);
  await expect(page.getByTestId("billing-plans-cancel-contract")).toBeVisible();
  await shot(page, "01-04-subscribed");

  const confirmation = await mailCapture(request, tenant.admin.email, {
    match: (mail) => CONFIRMATION_SUBJECT.test(mail.subject),
  });
  await shotMail(page, "02-01-confirmation-mail", confirmation);

  await openPlans(page);
  await shot(page, "03-01-cancel-button");
  await page.getByTestId("billing-plans-cancel-contract").click();
  await expect(page.getByTestId("cancel-contract-dialog")).toBeVisible();
  await shot(page, "03-02-cancel-dialog-form");
  await page.getByTestId("cancel-contract-continue").click();
  await expect(page.getByTestId("cancel-contract-submit")).toBeVisible();
  await shot(page, "03-03-cancel-dialog-confirm");
  await page.getByTestId("cancel-contract-submit").click();
  await expect(page.getByTestId("cancel-contract-receipt")).toBeVisible();
  await shot(page, "03-04-cancel-dialog-receipt");
  await page.getByTestId("cancel-contract-done").click();
  await expect(page.getByTestId("checkout-consent-dialog")).toBeHidden();
  await postSubscriptionCancelScheduled(request, {
    tenantId: tenant.id,
    tier: "starter",
    ...subscription,
  });
  await openPlans(page);
  await expect(page.getByTestId("billing-plans-panel-cancel-scheduled")).toBeVisible();
  await shot(page, "03-05-panel-after-cancel");

  const receipt = await mailCapture(request, tenant.admin.email, {
    match: (mail) => !CONFIRMATION_SUBJECT.test(mail.subject),
  });
  await shotMail(page, "03-06-cancel-receipt-mail", receipt);
});

test("flow 4: public cancellation pages on the platform host", async ({
  page,
  request,
  seedTenant,
  baseURL,
}) => {
  const tenant = await seedTenant({ admin: { email: "declarant-{tenantId}@gallery.example" } });
  await postSubscriptionCreated(request, { tenantId: tenant.id, tier: "pro" });
  await page.context().clearCookies();
  await useOwnClientIp(page);

  await page.goto(apexUrl(baseURL, "/legal/kuendigen"));
  await expect(page.locator('input[name="email"]')).toBeVisible();
  await shot(page, "04-01-public-form-de");

  await fillDeclaration(page, tenant.admin.email);
  await shot(page, "04-02-public-form-filled-de");
  await page.locator('button[type="submit"]').click();
  await expect(page.locator('button[name="step"][value="confirm"]')).toBeVisible();
  await shot(page, "04-03-public-review-de");
  await page.locator('button[name="step"][value="confirm"]').click();
  await expect(page.locator("code")).toBeVisible();
  await shot(page, "04-04-public-receipt-de");

  const receipt = await mailCapture(request, tenant.admin.email);
  await shotMail(page, "04-05-public-receipt-mail-de", receipt);

  await useOwnClientIp(page);
  await page.goto(apexUrl(baseURL, "/legal/cancel"));
  await shot(page, "04-06-public-form-en");
  await fillDeclaration(page, `nobody-${randomUUID()}@gallery.example`);
  await page.locator('button[type="submit"]').click();
  await page.locator('button[name="step"][value="confirm"]').click();
  await expect(page.locator("code")).toBeVisible();
  await shot(page, "04-07-public-receipt-en");

  // An email that matches no contract is routed to the operator, not dropped.
  const operatorNotice = await mailCapture(request, GALLERY_OPERATOR_EMAIL);
  await shotMail(page, "04-08-operator-notice-mail", operatorNotice);
});

test("flow 5: error states", async ({ page, request, seedTenant, baseURL }) => {
  await seedTenant({ admin: { email: "errors-{tenantId}@gallery.example" } });

  // Request shaping, not a mocked dispatcher: the server still decides.
  await page.route("**/api/write", async (route) => {
    const body = route.request().postDataJSON();
    if (body?.type?.endsWith("start-plan-checkout") && body.payload?.consent) {
      await route.continue({
        postData: JSON.stringify({
          ...body,
          payload: {
            ...body.payload,
            consent: {
              ...body.payload.consent,
              earlyPerformanceRequested: false,
              withdrawalLossAcknowledged: false,
            },
          },
        }),
      });
      return;
    }
    await route.fallback();
  });
  await openPlans(page);
  await startCheckout(page);
  await tickBothConsents(page);
  await page.getByTestId("checkout-consent-order").click();
  await expect(page.getByTestId("checkout-consent-error")).toBeVisible();
  await shot(page, "05-01-consent-missing-422");
  await page.unroute("**/api/write");

  await page.context().clearCookies();
  await useOwnClientIp(page);
  await page.goto(apexUrl(baseURL, "/legal/kuendigen"));
  await fillDeclaration(page, `unknown-${randomUUID()}@gallery.example`);
  await page.locator('button[type="submit"]').click();
  await page.locator('button[name="step"][value="confirm"]').click();
  await expect(page.locator("code")).toBeVisible();
  await shot(page, "05-02-unknown-email-identical-receipt");

  const apexForm = await request.get(apexUrl(baseURL, "/legal/cancel"));
  expect(apexForm.status()).toBe(200);
  expect(await apexForm.text()).not.toContain("tenant_required");
  await useOwnClientIp(page);
  await page.goto(apexUrl(baseURL, "/legal/cancel"));
  await shot(page, "05-03-platform-host-page-works");
});

async function offerMor(request: APIRequestContext, tenantId: string): Promise<void> {
  const response = await request.post(`/gallery/mor/${tenantId}`);
  expect(response.status()).toBe(204);
}

test("flow 6: provider choice in the checkout dialog", async ({ page, request, seedTenant }) => {
  const tenant = await seedTenant({ admin: { email: "chooser-{tenantId}@gallery.example" } });
  await offerMor(request, tenant.id);
  const choice = page.getByTestId("checkout-provider-choice");

  await openPlans(page);
  await expect(page.getByRole("article", { name: "Starter", exact: true })).toContainText("9,00");
  await shot(page, "06-01-plans-two-providers");

  await startCheckout(page);
  await expect(choice.getByRole("radio", { name: /Stripe/ })).toBeChecked();
  await expect(choice).toContainText("Rechnung von Gallery Beispiel GmbH");
  await shot(page, "06-02-dialog-stripe-selected");

  await page.getByTestId("checkout-provider-choice-gallery-mock-mor").click();
  await expect(choice.getByRole("radio", { name: /Paddle/ })).toBeChecked();
  await expect(page.getByTestId("checkout-consent-summary")).toContainText("9,90");
  await shot(page, "06-03-dialog-paddle-selected");
  await applyDefaultTheme(page, "default-dark");
  await shot(page, "06-04-dialog-paddle-selected-dark");
  await applyDefaultTheme(page, "default-light");

  await tickBothConsents(page);
  await page.getByTestId("checkout-consent-order").click();
  await page.waitForURL(/provider=mor/);
  expect(new URL(page.url()).searchParams.get("provider")).toBe("mor");
});

test("flow 7: in-app plan switch with consent", async ({ page, request, seedTenant }) => {
  const tenant = await seedTenant({ admin: { email: "switcher-{tenantId}@gallery.example" } });
  await offerMor(request, tenant.id);
  await postSubscriptionCreated(request, {
    tenantId: tenant.id,
    tier: "starter",
    provider: GALLERY_MOR_PROVIDER,
  });

  await openPlans(page);
  await shot(page, "07-01-plans-before-switch");
  await page.getByRole("article", { name: "Pro", exact: true }).getByRole("button").click();
  const dialog = page.getByTestId("plan-switch-confirm-dialog");
  await expect(dialog).toBeVisible();
  await expect(page.getByTestId("plan-switch-summary")).toContainText("19,90");
  await expect(page.getByTestId("plan-switch-confirm-order")).toBeDisabled();
  await shot(page, "07-02-plan-switch-dialog-unchecked");
  await applyDefaultTheme(page, "default-dark");
  await shot(page, "07-05-plan-switch-dialog-dark");
  await applyDefaultTheme(page, "default-light");

  await page.locator("#plan-switch-early-performance").check();
  await page.locator("#plan-switch-withdrawal-loss").check();
  await expect(page.getByTestId("plan-switch-confirm-order")).toBeEnabled();
  await shot(page, "07-03-plan-switch-dialog-checked");

  // The mock refuses to apply without a consent id, so the banner proves the
  // consent travelled with the switch.
  await page.getByTestId("plan-switch-confirm-order").click();
  await expect(page.getByTestId("billing-plans-panel-switch-requested")).toBeVisible();
  await expect(dialog).toBeHidden();
  await shot(page, "07-04-plan-switch-requested");
});

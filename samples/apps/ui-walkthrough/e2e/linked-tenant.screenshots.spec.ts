// @runtime test
// Karin Vogel works in two administrations. A link names a page of the second one while she is in
// the first; a tab left open in the first writes after another tab switched. The pictures are
// written only with SCREENSHOT_DIR set; the checks run always. Only this spec signs her in, and
// every test starts in a fresh browser context.

import {
  CSRF_COOKIE_NAME,
  captureScreenshot,
  expect,
  boundaryGuardedTest as test,
} from "@cosmicdrift/kumiko-testing/e2e";
import type { Browser, BrowserContext, Page } from "@playwright/test";
import { z } from "zod";
import {
  LINKED_LEASE,
  LINKED_PASSWORD,
  LINKED_PERSON,
  LINKED_TENANTS,
} from "../src/app/auth-constants";

const DESKTOP = { width: 1440, height: 900 } as const;
const PHONE = { width: 390, height: 844 } as const;
const { first, second } = LINKED_TENANTS;
const STALE_TAB_LEASE = { mieter: "Familie Sommer", liegenschaft: "Birkenweg 9" } as const;
const MISMATCH_TEXT = `Dieser Tab gehört zu ${first.tenantName}.`;

test.use({ locale: "de-DE", viewport: DESKTOP });
test.describe.configure({ mode: "default" });

const leaseRowsSchema = z.object({
  data: z.object({ rows: z.array(z.object({ id: z.string(), mieter: z.string().nullable() })) }),
});

async function shot(page: Page, name: string): Promise<void> {
  await page.evaluate(() => document.fonts.ready);
  await captureScreenshot(page, name);
}

async function shotOnPhone(page: Page, name: string): Promise<void> {
  await page.setViewportSize(PHONE);
  await shot(page, name);
  await page.setViewportSize(DESKTOP);
}

async function csrfOf(context: BrowserContext): Promise<string> {
  const csrf = (await context.cookies()).find((c) => c.name === CSRF_COOKIE_NAME)?.value;
  if (csrf === undefined) throw new Error(`no ${CSRF_COOKIE_NAME} cookie after the login`);
  return csrf;
}

async function switchTenantViaApi(context: BrowserContext, tenantId: string): Promise<void> {
  const res = await context.request.post("/api/auth/switch-tenant", {
    headers: { "x-csrf-token": await csrfOf(context) },
    data: { tenantId },
  });
  const body = await res.text();
  expect(res.ok() || body.includes("already_in_tenant"), body).toBe(true);
}

async function signIn(context: BrowserContext, tenantId: string): Promise<void> {
  const res = await context.request.post("/api/auth/login", {
    data: { email: LINKED_PERSON.email, password: LINKED_PASSWORD },
  });
  expect(res.ok(), await res.text()).toBe(true);
  await switchTenantViaApi(context, tenantId);
}

// The leases of an administration as the server holds them, read in a separate browser context so
// the check does not touch the cookies of the tab under test.
async function leasesOf(browser: Browser, baseURL: string | undefined, tenantId: string) {
  const context = await browser.newContext({ baseURL: baseURL ?? "" });
  try {
    await signIn(context, tenantId);
    const res = await context.request.post("/api/query", {
      headers: { "x-csrf-token": await csrfOf(context) },
      data: { type: "rental:query:lease:list", payload: {} },
    });
    expect(res.ok(), await res.text()).toBe(true);
    return leaseRowsSchema.parse(await res.json()).data.rows;
  } finally {
    await context.close();
  }
}

async function secondLeaseId(browser: Browser, baseURL: string | undefined): Promise<string> {
  const row = (await leasesOf(browser, baseURL, second.tenantId)).find(
    (lease) => lease.mieter === LINKED_LEASE.mieter,
  );
  if (row === undefined)
    throw new Error("the seeded lease of the second administration is missing");
  return row.id;
}

const askTitle = (page: Page) => page.getByText(`Diese Seite gehört zu ${second.tenantName}`);
const switchButton = (page: Page) =>
  page.getByRole("button", { name: `Zu ${second.tenantName} wechseln` });
const stayButton = (page: Page) =>
  page.getByRole("button", { name: `In ${first.tenantName} bleiben` });
const mieterInput = (page: Page) => page.getByTestId("field-mieter").locator("input");

test("link into the other administration asks first, then switches or stays", async ({
  page,
  browser,
  baseURL,
}) => {
  const leaseId = await secondLeaseId(browser, baseURL);
  await signIn(page.context(), first.tenantId);

  const link = `/lease-edit/${leaseId}?notificationTenant=${second.tenantId}`;
  await page.goto(link);
  await expect(askTitle(page)).toBeVisible();
  await expect(page.getByText(`Du arbeitest gerade in ${first.tenantName}.`)).toBeVisible();
  await expect(page.getByText(/auth\.linkedTenant/)).toHaveCount(0);
  await expect(page.getByTestId("render-edit-form")).toHaveCount(0);
  await shot(page, "rueckfrage");
  await shotOnPhone(page, "rueckfrage-mobil");

  await switchButton(page).click();
  await expect(mieterInput(page)).toHaveValue(LINKED_LEASE.mieter);
  await expect(page).not.toHaveURL(/notificationTenant/);
  await expect(page.getByRole("button", { name: LINKED_PERSON.name })).toContainText(
    second.tenantName,
  );
  await shot(page, "nach-wechsel");

  // Back in the first administration with the same link, "stay" opens the app of the first one.
  await switchTenantViaApi(page.context(), first.tenantId);
  await page.goto(link);
  await expect(askTitle(page)).toBeVisible();
  await stayButton(page).click();
  await expect(askTitle(page)).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Mietverträge" }).first()).toBeVisible();
  await expect(mieterInput(page)).toHaveCount(0);
});

test("link without a session: sign in first, then the question", async ({
  page,
  browser,
  baseURL,
}) => {
  const leaseId = await secondLeaseId(browser, baseURL);
  await page.goto(`/lease-edit/${leaseId}?notificationTenant=${second.tenantId}`);
  await page.getByLabel("E-Mail").fill(LINKED_PERSON.email);
  await page.getByRole("textbox", { name: "Passwort" }).fill(LINKED_PASSWORD);
  await shot(page, "link-ohne-anmeldung");
  await page.getByRole("button", { name: "Einloggen" }).click();
  await expect(askTitle(page)).toBeVisible();
  await expect(stayButton(page)).toBeVisible();
  await shot(page, "rueckfrage-nach-anmeldung");
  await switchButton(page).click();
  await expect(mieterInput(page)).toHaveValue(LINKED_LEASE.mieter);
});

test("old tab: saving after another tab switched saves nothing and keeps the input", async ({
  page,
  browser,
  baseURL,
}) => {
  await signIn(page.context(), first.tenantId);
  await page.goto("/lease-edit");
  await mieterInput(page).fill(STALE_TAB_LEASE.mieter);
  await page.getByTestId("field-liegenschaft").locator("input").fill(STALE_TAB_LEASE.liegenschaft);

  await page.getByTestId("field-beginn").locator("input").fill("01.04.2026");
  await page.getByTestId("field-grundmiete").locator("input").fill("910");

  const otherTab = await page.context().newPage();
  await otherTab.goto("/");
  await switchTenantViaApi(page.context(), second.tenantId);
  await otherTab.reload();
  await expect(otherTab.getByRole("link", { name: "Mietverträge" }).first()).toBeVisible();

  await page.getByTestId("render-edit-submit").click();
  await expect(page.getByText(MISMATCH_TEXT).first()).toBeVisible();
  await expect(page.getByText(/auth\.errors|tenant_mismatch/)).toHaveCount(0);
  await expect(mieterInput(page)).toHaveValue(STALE_TAB_LEASE.mieter);
  await expect(page.getByTestId("field-liegenschaft").locator("input")).toHaveValue(
    STALE_TAB_LEASE.liegenschaft,
  );
  await shot(page, "alter-tab-formular");

  for (const tenantId of [first.tenantId, second.tenantId]) {
    const rows = await leasesOf(browser, baseURL, tenantId);
    expect(rows.map((lease) => lease.mieter)).not.toContain(STALE_TAB_LEASE.mieter);
  }

  // The list is fetched again by the tab's own navigation, not by a page load.
  await page.getByRole("link", { name: "Mietverträge" }).first().click();
  await page.getByRole("button", { name: "Verwerfen" }).click();
  await expect(page.getByTestId("render-edit-form")).toHaveCount(0);
  await expect(page.getByText(MISMATCH_TEXT).first()).toBeVisible();
  await expect(page.getByText(/auth\.errors|tenant_mismatch/)).toHaveCount(0);
  await shot(page, "alter-tab-liste");

  // What the message promises: once the other tab is back, this one goes on without a reload.
  await switchTenantViaApi(page.context(), first.tenantId);
  await page.getByRole("button", { name: "Erneut versuchen" }).click();
  await expect(page.getByText(MISMATCH_TEXT)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Erneut versuchen" })).toHaveCount(0);
});

test("switch refused by the server: says so and offers another try", async ({
  page,
  browser,
  baseURL,
}) => {
  const leaseId = await secondLeaseId(browser, baseURL);
  await signIn(page.context(), first.tenantId);
  await page.goto(`/lease-edit/${leaseId}?notificationTenant=${second.tenantId}`);
  await expect(askTitle(page)).toBeVisible();

  await page.route("**/api/auth/switch-tenant", (route) =>
    route.fulfill({ status: 403, contentType: "application/json", body: "{}" }),
  );
  await switchButton(page).click();
  await expect(
    page.getByText("Der Wechsel hat nicht geklappt. Versuche es bitte noch einmal."),
  ).toBeVisible();
  await expect(switchButton(page)).toBeEnabled();
  await expect(stayButton(page)).toBeEnabled();
  await shot(page, "wechsel-fehlgeschlagen");
});

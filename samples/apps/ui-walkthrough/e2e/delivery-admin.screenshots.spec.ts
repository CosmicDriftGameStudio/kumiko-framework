// @runtime test
// The support desk's masks for delivery: log, address search, history of an address, blocked
// addresses, held deliveries, and the hint in the person's own settings, then the two flows that
// change that data: lift the block, let the held mail go out. One serial file, because the pictures
// and their checks need the seeded block and hold, and a second file would run beside this one.

import {
  captureScreenshot,
  expect,
  boundaryGuardedTest as test,
} from "@cosmicdrift/kumiko-testing/e2e";
import type { Page } from "@playwright/test";
import {
  PLATFORM_ADMIN_EMAIL,
  PLATFORM_ADMIN_PASSWORD,
  TENANT_ADMIN_EMAIL,
  TENANT_ADMIN_PASSWORD,
} from "../src/app/auth-constants";
import { loginAs } from "./_helpers/login";

const DESKTOP = { width: 1440, height: 900 } as const;
const PHONE = { width: 390, height: 844 } as const;

test.use({ locale: "de-DE", viewport: DESKTOP });
test.describe.configure({ mode: "serial" });

async function shot(page: Page, name: string, withPhone = false): Promise<void> {
  await page.evaluate(() => document.fonts.ready);
  await captureScreenshot(page, name);
  if (!withPhone) return;
  await page.setViewportSize(PHONE);
  await page.evaluate(() => document.fonts.ready);
  await captureScreenshot(page, `${name}-schmal`);
  await page.setViewportSize(DESKTOP);
}

async function searchAddress(page: Page): Promise<void> {
  await page.goto("/delivery-log");
  await page.getByRole("button", { name: "Nach Adresse suchen" }).click();
  await page.getByLabel("E-Mail-Adresse").fill(TENANT_ADMIN_EMAIL);
  await page.getByLabel("Anlass").fill("Anruf, Mail nicht angekommen");
}

test("m1 log shows plain status words and reasons", async ({ page }) => {
  await loginAs(page, PLATFORM_ADMIN_EMAIL, PLATFORM_ADMIN_PASSWORD);
  await page.goto("/delivery-log");
  await expect(page.getByText("Unzustellbar").first()).toBeVisible();
  await shot(page, "m1-versandprotokoll", true);
});

test("m2 search by address in a drawer", async ({ page }) => {
  await loginAs(page, PLATFORM_ADMIN_EMAIL, PLATFORM_ADMIN_PASSWORD);
  await searchAddress(page);
  await shot(page, "m2-nach-adresse-suchen");
});

test("m3 history of the blocked address", async ({ page }) => {
  await loginAs(page, PLATFORM_ADMIN_EMAIL, PLATFORM_ADMIN_PASSWORD);
  await searchAddress(page);
  await page.getByRole("button", { name: "Suchen" }).click();
  await expect(page.getByText("Gesperrt, weil E-Mails zurückkamen").first()).toBeVisible();
  await expect(page.getByText("Unzustellbar").first()).toBeVisible();
  await shot(page, "m3-verlauf-der-adresse", true);
  await page.getByRole("button", { name: "Sperre aufheben" }).first().click();
  await expect(page.getByText(/Danach gehen wieder E-Mails von .+ an diese Adresse/)).toBeVisible();
  await shot(page, "m3-rueckfrage-sperre-aufheben");
});

test("m4 blocked addresses", async ({ page }) => {
  await loginAs(page, PLATFORM_ADMIN_EMAIL, PLATFORM_ADMIN_PASSWORD);
  await page.goto("/delivery-blocked-addresses");
  await expect(page.getByText("Gesperrt seit").first()).toBeVisible();
  await shot(page, "m4-gesperrte-adressen");
});

test("m5 held deliveries", async ({ page }) => {
  await loginAs(page, PLATFORM_ADMIN_EMAIL, PLATFORM_ADMIN_PASSWORD);
  await page.goto("/delivery-holds");
  await expect(page.getByText("Wartend").first()).toBeVisible();
  await shot(page, "m5-versandpausen", true);
  await page.getByRole("button", { name: "Weiter senden" }).first().click();
  await expect(page.getByText(/Wartende Nachrichten: 1/)).toBeVisible();
  await shot(page, "m5-rueckfrage-weiter-senden");
});

test("m6 hold sending form", async ({ page }) => {
  await loginAs(page, PLATFORM_ADMIN_EMAIL, PLATFORM_ADMIN_PASSWORD);
  await page.goto("/delivery-holds");
  await page.getByRole("button", { name: "Versand anhalten" }).click();
  await expect(page.getByLabel("Grund")).toBeVisible();
  await shot(page, "m6-versand-anhalten");
});

test("m7 own settings warn about the bouncing address", async ({ page }) => {
  await loginAs(page, TENANT_ADMIN_EMAIL, TENANT_ADMIN_PASSWORD);
  await page.goto("/notification-settings");
  await expect(page.getByText("E-Mails an deine Adresse kommen zurück")).toBeVisible();
  await shot(page, "m7-einstellungen-adresse-gesperrt");
});

test("search an address, read the history, lift the block", async ({ page }) => {
  await loginAs(page, PLATFORM_ADMIN_EMAIL, PLATFORM_ADMIN_PASSWORD);
  await page.goto("/delivery-log");
  await page.getByRole("button", { name: "Nach Adresse suchen" }).click();
  await page.getByLabel("E-Mail-Adresse").fill(TENANT_ADMIN_EMAIL);
  await page.getByLabel("Anlass").fill("Anruf, Mail nicht angekommen");
  await page.getByRole("button", { name: "Suchen" }).click();

  await expect(page.getByText("Gesperrt, weil E-Mails zurückkamen").first()).toBeVisible();
  await expect(page.getByText("Unzustellbar").first()).toBeVisible();

  await page.getByRole("button", { name: "Sperre aufheben" }).first().click();
  await page.getByRole("button", { name: "Sperre aufheben" }).last().click();
  await expect(page.getByText("Erreichbar").first()).toBeVisible();
});

test("hold a kind of mail and let the waiting ones go out", async ({ page }) => {
  await loginAs(page, PLATFORM_ADMIN_EMAIL, PLATFORM_ADMIN_PASSWORD);
  await page.goto("/delivery-holds");
  await expect(page.getByText("Anmeldecodes und Sicherheitsmails gehen immer raus.")).toBeVisible();
  await page.getByRole("button", { name: "Weiter senden" }).first().click();
  await expect(
    page.getByText(/Wartende Nachrichten: 1\. Jede geht in den nächsten 10 Minuten einmal raus/),
  ).toBeVisible();
  await page.getByRole("button", { name: "Weiter senden" }).last().click();
  // The seeded ended hold plus the one just released.
  await expect(page.getByText("Läuft wieder")).toHaveCount(2);
});

// @runtime test
// The operator masks for broadcast messages, seen by the author and by the second person. Runs only
// with SCREENSHOT_DIR set. One serial file: the pictures build on the messages of seed-broadcasts.

import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  captureScreenshot,
  E2E_TIMEOUT_MS,
  expect,
  boundaryGuardedTest as test,
} from "@cosmicdrift/kumiko-testing/e2e";
import type { Page } from "@playwright/test";
import {
  BROADCAST_MAIL_FILE_NAME,
  PLATFORM_ADMIN_EMAIL,
  PLATFORM_ADMIN_PASSWORD,
  SECOND_OPERATOR_EMAIL,
  SECOND_OPERATOR_PASSWORD,
} from "../src/app/auth-constants";

const DESKTOP = { width: 1440, height: 900 } as const;
const PHONE = { width: 390, height: 844 } as const;

test.use({ locale: "de-DE", viewport: DESKTOP });
test.describe.configure({ mode: "serial" });

const AUTHOR = { email: PLATFORM_ADMIN_EMAIL, password: PLATFORM_ADMIN_PASSWORD } as const;
const SECOND = { email: SECOND_OPERATOR_EMAIL, password: SECOND_OPERATOR_PASSWORD } as const;

async function signIn(page: Page, who: { email: string; password: string }): Promise<void> {
  const res = await page.request.post("/api/auth/login", { data: who });
  expect(res.ok(), `${res.status()} ${await res.text()}`).toBe(true);
}

async function shot(page: Page, name: string, withPhone = false): Promise<void> {
  await page.evaluate(() => document.fonts.ready);
  await captureScreenshot(page, name);
  if (!withPhone) return;
  await page.setViewportSize(PHONE);
  await page.evaluate(() => document.fonts.ready);
  await captureScreenshot(page, `${name}-handy`);
  await page.setViewportSize(DESKTOP);
}

// The seed tells its story in the background, so the list fills within seconds.
async function openList(page: Page, subject: string): Promise<void> {
  await expect(async () => {
    await page.goto("/broadcast-list");
    await expect(page.getByText(subject).first()).toBeVisible({ timeout: E2E_TIMEOUT_MS.expect });
  }).toPass({ timeout: E2E_TIMEOUT_MS.webServer });
}

async function openMessage(page: Page, subject: string): Promise<void> {
  await openList(page, subject);
  await page.getByRole("row").filter({ hasText: subject }).first().click();
  await expect(page.getByRole("heading", { name: subject }).first()).toBeVisible();
}

test("list with every state", async ({ page }) => {
  await signIn(page, AUTHOR);
  await openList(page, "Neue Funktion: Mitteilungen");
  await expect(page.getByText("Angehalten").first()).toBeVisible();
  // The seed sends the finished message in the background; reload until the row says it is done.
  const sentRow = page.getByRole("row").filter({ hasText: "Neue Funktion: Mitteilungen" });
  await expect(async () => {
    await page.reload();
    await expect(sentRow.getByText("Abgeschlossen")).toBeVisible();
  }).toPass({ timeout: E2E_TIMEOUT_MS.poll });
  await shot(page, "rund-liste");
  await page.setViewportSize(PHONE);
  await shot(page, "rund-handy-liste");
  await page.setViewportSize(DESKTOP);
});

test("a draft with its recipients", async ({ page }) => {
  await signIn(page, AUTHOR);
  await openMessage(page, "Neue Öffnungszeiten der Hotline");
  await shot(page, "rund-entwurf");
});

test("preview and test mail", async ({ page }) => {
  await signIn(page, AUTHOR);
  await openMessage(page, "Neue Öffnungszeiten der Hotline");
  await page.getByRole("button", { name: "Probe an mich" }).click();
  await expect(
    page
      .getByRole("region", { name: /Benachrichtigungen/ })
      .getByText("Probe an dich abgeschickt."),
  ).toBeVisible();
  await shot(page, "rund-vorschau");
});

test("the second person decides", async ({ page }) => {
  await signIn(page, SECOND);
  await openMessage(page, "Wartung am Samstag");
  await expect(page.getByRole("button", { name: "Freigeben" })).toBeEnabled();
  await shot(page, "rund-freigabe", true);
});

test("the author sees why she cannot approve", async ({ page }) => {
  await signIn(page, AUTHOR);
  await openMessage(page, "Wartung am Samstag");
  await expect(
    page.getByText("Eigener Text: Freigeben muss eine andere Person.").first(),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Freigeben" })).toBeDisabled();
  await shot(page, "rund-eigene");
});

test("a rejected draft shows the reason", async ({ page }) => {
  await signIn(page, AUTHOR);
  await openMessage(page, "Umfrage zur Hotline");
  await expect(page.getByText("Die Umfrage braucht erst eine Einwilligung")).toBeVisible();
  await shot(page, "rund-abgelehnt");
});

test("a running message can be stopped", async ({ page }) => {
  await signIn(page, SECOND);
  await openMessage(page, "Jahreswechsel: Ihre Abrechnung");
  await expect(page.getByRole("button", { name: "Anhalten" })).toBeVisible();
  await shot(page, "rund-laeuft", true);
});

test("a stopped message can go on or end", async ({ page }) => {
  await signIn(page, SECOND);
  await openMessage(page, "Rechnungen im Januar");
  await expect(page.getByRole("button", { name: "Fortsetzen" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Kopieren und korrigieren" })).toBeVisible();
  await shot(page, "rund-angehalten");
});

test("the second person checks who gets it", async ({ page }) => {
  await signIn(page, SECOND);
  await openMessage(page, "Wartung am Samstag");
  await page.getByRole("button", { name: "Wer sie bekommt" }).click();
  await expect(page.getByText("Anna Berger").first()).toBeVisible();
  await expect(page.getByText("Hausverwaltung Berger").first()).toBeVisible();
  await expect(page.getByText("Dev Tenant")).toHaveCount(0);
  await shot(page, "rund-empfaenger");
});

test("the empty form for a new message", async ({ page }) => {
  await signIn(page, AUTHOR);
  await page.goto("/broadcast-list");
  await page.getByRole("button", { name: "Neue Nachricht" }).first().click();
  await expect(page.getByLabel("Betreff")).toBeVisible();
  await shot(page, "rund-neu");
});

// The message went through the send job and the mail renderer; the seed saved what arrived.
test("the mail as the recipient reads it", async ({ page }) => {
  await signIn(page, AUTHOR);
  await openMessage(page, "Neue Funktion: Mitteilungen");
  await expect(async () => {
    await page.reload();
    await expect(page.getByText("zurückgekommen").first()).toBeVisible({
      timeout: E2E_TIMEOUT_MS.expect,
    });
  }).toPass({ timeout: E2E_TIMEOUT_MS.poll });
  await page.goto(`file://${join(tmpdir(), BROADCAST_MAIL_FILE_NAME)}`);
  await expect(page.getByText("Wer keine E-Mails möchte").first()).toBeVisible();
  await shot(page, "rund-mail");
});

test("a sent message with its proof", async ({ page }) => {
  await signIn(page, AUTHOR);
  await openMessage(page, "Neue Funktion: Mitteilungen");
  await expect(page.getByText("zurückgekommen").first()).toBeVisible();
  await expect(page.getByText("nur in der App").first()).toBeVisible();
  await shot(page, "rund-ergebnis");
});

test("changing an approved message", async ({ page }) => {
  await signIn(page, AUTHOR);
  await openMessage(page, "Jahreswechsel: Ihre Abrechnung");
  await page.getByRole("button", { name: "Ändern" }).click();
  await expect(page.getByText("braucht sie danach eine neue Freigabe").first()).toBeVisible();
  await shot(page, "rund-aendern");
});

test("stopping a running message asks for a reason", async ({ page }) => {
  await signIn(page, SECOND);
  await openMessage(page, "Jahreswechsel: Ihre Abrechnung");
  await page.getByRole("button", { name: "Anhalten" }).click();
  await expect(
    page.getByText("auch E-Mails, die schon zum Versand bereitstehen").first(),
  ).toBeVisible();
  await shot(page, "rund-anhalten");
});

test("rejecting a message asks for a reason", async ({ page }) => {
  await signIn(page, SECOND);
  await openMessage(page, "Wartung am Samstag");
  await page.getByRole("button", { name: "Ablehnen" }).click();
  await expect(page.getByText("Diesen Satz liest die verfassende Person.").first()).toBeVisible();
  await shot(page, "rund-ablehnen");
});

test("who got it, after sending", async ({ page }) => {
  await signIn(page, AUTHOR);
  await openMessage(page, "Neue Funktion: Mitteilungen");
  await expect(page.getByText("zurückgekommen").first()).toBeVisible();
  await page.getByRole("button", { name: "Wer sie bekommt" }).click();
  await expect(page.getByText("Per E-Mail abgeschickt").first()).toBeVisible();
  await shot(page, "rund-empfaenger-ergebnis");
});

test("cancelling for good says what it means", async ({ page }) => {
  await signIn(page, SECOND);
  await openMessage(page, "Rechnungen im Januar");
  await page.getByRole("button", { name: "Endgültig beenden" }).click();
  await expect(page.getByText("bekommt sie dann nicht mehr").first()).toBeVisible();
  await shot(page, "rund-abbrechen");
});

// Last on purpose: it takes the approved message back to a draft.
test("a withdrawn approval stays in the history", async ({ page }) => {
  await signIn(page, AUTHOR);
  await openMessage(page, "Jahreswechsel: Ihre Abrechnung");
  await page.getByRole("button", { name: "Weitere Aktionen" }).first().click();
  await page.getByRole("menuitem", { name: "Zurücknehmen" }).click();
  await expect(page.getByText("Freigabe zurückgenommen").first()).toBeVisible();
  await shot(page, "rund-zurueckgenommen");
});

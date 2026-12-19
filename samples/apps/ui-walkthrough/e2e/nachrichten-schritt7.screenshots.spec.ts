// @runtime test
// Step 7 of the notification work for the office manager: the proof of a mail, substitutes, the
// sender, the team defaults per role and the menu. Runs only with SCREENSHOT_DIR set. One serial
// file: the pictures build on the seeded mails of seed-delivery-admin and seed-notices.

import {
  captureScreenshot,
  E2E_TIMEOUT_MS,
  expect,
  boundaryGuardedTest as test,
} from "@cosmicdrift/kumiko-testing/e2e";
import type { Page } from "@playwright/test";
import {
  DELIVERY_ADMIN_TENANT,
  NOTICES_PASSWORD,
  NOTICES_PEOPLE,
  TENANT_ADMIN_EMAIL,
  TENANT_ADMIN_PASSWORD,
} from "../src/app/auth-constants";

const DESKTOP = { width: 1440, height: 900 } as const;
const A4 = { width: 794, height: 1123 } as const;
const PHONE = { width: 390, height: 844 } as const;

test.use({ locale: "de-DE", viewport: DESKTOP });
test.describe.configure({ mode: "serial" });

// The end of a substitute entry in the form's own format, relative to the day the pictures are taken.
function daysFromToday(days: number): string {
  return new Date(Date.now() + days * 24 * 3600 * 1000).toLocaleDateString("de-DE", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
}

async function signIn(page: Page, email: string, password: string): Promise<void> {
  const res = await page.request.post("/api/auth/login", { data: { email, password } });
  expect(res.ok()).toBe(true);
}

// The seed's mail story belongs to the Seeblick administration, not to the admin's first one.
async function signInAtSeeblick(page: Page): Promise<void> {
  await signIn(page, TENANT_ADMIN_EMAIL, TENANT_ADMIN_PASSWORD);
  const csrf = (await page.context().cookies()).find((c) => c.name === "kumiko_csrf")?.value ?? "";
  const res = await page.request.post("/api/auth/switch-tenant", {
    headers: { "x-csrf-token": csrf },
    data: { tenantId: DELIVERY_ADMIN_TENANT.tenantId },
  });
  expect(res.ok()).toBe(true);
}

const signInNotices = (page: Page, email: string): Promise<void> =>
  signIn(page, email, NOTICES_PASSWORD);

async function shot(page: Page, name: string, withPhone = false): Promise<void> {
  await page.evaluate(() => document.fonts.ready);
  await captureScreenshot(page, name);
  if (!withPhone) return;
  await page.setViewportSize(PHONE);
  await page.evaluate(() => document.fonts.ready);
  await captureScreenshot(page, `${name}-handy`);
  await page.setViewportSize(DESKTOP);
}

// The seed tells its mail story in the background, so the log fills within seconds.
async function openProofOf(page: Page, resultText: RegExp | string): Promise<void> {
  await expect(async () => {
    await page.goto("/delivery-log");
    await expect(page.getByText("Unzustellbar").first()).toBeVisible({
      timeout: E2E_TIMEOUT_MS.expect,
    });
  }).toPass({ timeout: E2E_TIMEOUT_MS.poll });
  const mailRow = page
    .getByRole("row")
    .filter({ hasText: "E-Mail" })
    .filter({ hasText: resultText });
  await mailRow.last().click();
  await expect(page.getByText("Stand der Angaben").first()).toBeVisible();
}

test("protocol with filters and a substitute row", async ({ page }) => {
  await signInNotices(page, NOTICES_PEOPLE.thomas.email);
  await page.goto("/delivery-log");
  await expect(page.getByText(/Vertretung für Anna Berger/).first()).toBeVisible();
  // The broadcasts of the sample fill the first page; the team leader looks for one person.
  await page.getByPlaceholder("Person oder Art").fill("Jonas");
  await expect(
    page.getByText("Thomas Berger", { exact: true }).and(page.getByRole("cell")),
  ).toHaveCount(0);
  await expect(page.getByText(/Vertretung für Anna Berger/).first()).toBeVisible();
  await shot(page, "protokoll", true);
});

test("proof of a mail with text", async ({ page }) => {
  await signInAtSeeblick(page);
  await openProofOf(page, /^(?!.*(Unzustellbar|Nicht gesendet|Wartet)).*$/s);
  await shot(page, "nachweis", true);
  // The sheet is judged as an A4 page, not as a wide screen.
  await page.emulateMedia({ media: "print" });
  await page.setViewportSize(A4);
  await shot(page, "nachweis-druck");
  // On a sheet shorter than the text the page itself grows; a scroll box would cut the rest off.
  await page.setViewportSize({ width: A4.width, height: 200 });
  const clipped = await page.evaluate(() => {
    const main = document.querySelector("main");
    return main === null || main.scrollHeight > main.clientHeight + 1;
  });
  expect(clipped).toBe(false);
  expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeGreaterThan(200);
  await page.setViewportSize(DESKTOP);
  await page.emulateMedia({ media: "screen" });
});

test("proof of a mail without a kept text", async ({ page }) => {
  await signInAtSeeblick(page);
  await openProofOf(page, "Nicht gesendet");
  await shot(page, "nachweis-ohne-text", true);
});

test("proof of a mail that came back", async ({ page }) => {
  await signInAtSeeblick(page);
  await openProofOf(page, "Unzustellbar");
  await page.goto("/delivery-log");
  await page.getByRole("button", { name: "Nicht angekommen" }).click();
  await expect(page.getByText("Betrifft: Wohnung 12, Lindenstraße 4").first()).toBeVisible();
  await shot(page, "protokoll-betrifft", true);
  await openProofOf(page, "Unzustellbar");
  await shot(page, "nachweis-zurueck");
});

test("substitutes: list and new entry with the proposed substitute", async ({ page }) => {
  await signInNotices(page, NOTICES_PEOPLE.thomas.email);
  await page.goto("/delivery-absences");
  await expect(page.getByText("Läuft").first()).toBeVisible();
  await shot(page, "vertretungen");
  await signInNotices(page, NOTICES_PEOPLE.anna.email);
  await page.goto("/delivery-absences");
  await page.getByRole("button", { name: "Vertretung eintragen" }).first().click();
  await expect(page.getByText("Wer ist weg")).toBeVisible();
  await expect(page.getByText("Jonas Berger").first()).toBeVisible();
  await expect(page.getByText("Ab heute heißt: gilt sofort.")).toBeVisible();
  await shot(page, "vertretung-vorschlag");
  await page.getByRole("textbox", { name: "bis (einschließlich)" }).fill(daysFromToday(10));
  await shot(page, "vertretung-neu", true);
});

test("substitutes as a plain member", async ({ page }) => {
  await signInNotices(page, NOTICES_PEOPLE.jonas.email);
  await page.goto("/delivery-absences");
  await shot(page, "vertretung-mitglied");
});

test("sender with preview", async ({ page }) => {
  await signInNotices(page, NOTICES_PEOPLE.thomas.email);
  await page.goto("/sender-settings");
  await page.getByLabel("Absendername").fill("Hausverwaltung Berger");
  await page.getByLabel("Antworten gehen an").fill("verwaltung@hv-berger.example");
  await expect(page.getByText("So sehen es die Empfänger")).toBeVisible();
  await shot(page, "absender");
});

test("sender test mail says it went out and what to check", async ({ page }) => {
  await signInNotices(page, NOTICES_PEOPLE.thomas.email);
  await page.goto("/sender-settings");
  await page.getByLabel("Antworten gehen an").fill("verwaltung@hv-berger.example");
  // The "sender with preview" test may have saved this value already; then nothing is left to save.
  const save = page.getByRole("button", { name: "Änderungen speichern" });
  if (await save.isEnabled()) await save.click();
  await page.getByRole("button", { name: "Test-Mail an mich" }).click();
  await expect(page.getByText("Abgeschickt an deine Adresse.")).toBeVisible();
  await shot(page, "absender-test");
});

test("team defaults with a chosen role", async ({ page }) => {
  await signInNotices(page, NOTICES_PEOPLE.thomas.email);
  await page.goto("/team-notification-settings");
  await page.getByLabel("Gilt für").click();
  await page.getByRole("option", { name: /Praktikum/ }).click();
  await expect(page.getByText(/Eigene Vorgabe für diese Rolle|Wie für alle/).first()).toBeVisible();
  await shot(page, "team-rolle", true);
});

test("menu group", async ({ page }) => {
  await signInNotices(page, NOTICES_PEOPLE.thomas.email);
  await page.goto("/team-notification-settings");
  await page.getByRole("link", { name: "Vertretungen" }).scrollIntoViewIfNeeded();
  await shot(page, "menue");
});

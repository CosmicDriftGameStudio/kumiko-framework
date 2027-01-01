// @runtime test
// Removed files of an invoice, clicked through by a clerk and an administrator: remove, save,
// open the list, view, restore, delete for good, read the log. Pictures land in SCREENSHOT_DIR, wide and as a phone.

import { readFileSync } from "node:fs";
import {
  captureScreenshot,
  expect,
  boundaryGuardedTest as test,
} from "@cosmicdrift/kumiko-testing/e2e";
import type { Page } from "@playwright/test";
import { ADMIN_PASSWORD, INVOICE_ADMIN, INVOICE_CLERK } from "../src/app/auth-constants";
import { loginAs } from "./_helpers/login";

test.use({ locale: "de-DE", viewport: { width: 1280, height: 900 } });

const PDF = readFileSync(new URL("./fixtures/rechnung-hausmeisterdienst.pdf", import.meta.url));
const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1280, height: 900 };
const PURGE_REASON = "Gehört zu einem anderen Objekt.";

type Person = typeof INVOICE_CLERK | typeof INVOICE_ADMIN;

async function signIn(page: Page, person: Person): Promise<void> {
  await page.context().clearCookies();
  await loginAs(page, person.email, ADMIN_PASSWORD);
}

async function csrfHeaders(page: Page): Promise<Record<string, string>> {
  const csrf = (await page.context().cookies()).find((c) => c.name === "kumiko_csrf")?.value;
  return csrf === undefined ? {} : { "x-csrf-token": csrf };
}

async function write(page: Page, type: string, payload: object): Promise<string> {
  const response = await page.request.post("/api/write", {
    data: { type, payload },
    headers: await csrfHeaders(page),
  });
  expect(response.ok(), await response.text()).toBe(true);
  return ((await response.json()) as { data: { id: string } }).data.id;
}

type FileTarget = { entityType: string; entityId: string; fieldName: string };

async function upload(page: Page, target: FileTarget, name: string) {
  const response = await page.request.post("/api/files", {
    multipart: {
      ...target,
      file: { name, mimeType: "application/pdf", buffer: PDF },
    },
    headers: await csrfHeaders(page),
  });
  expect(response.status(), await response.text()).toBe(201);
  return ((await response.json()) as { id: string }).id;
}

/** An invoice with one attachment that stays and two that each of the two people takes out. */
async function invoiceWithRemovedAttachments(page: Page) {
  await signIn(page, INVOICE_CLERK);
  const id = await write(page, "house-invoices:write:house-invoice:create", {
    titel: "Heizungswartung Lindenstraße 14",
  });
  const target = { entityType: "house-invoice", entityId: id, fieldName: "anhaenge" };
  const kept = await upload(page, target, "Wartungsprotokoll_2026.pdf");
  const scan = await upload(page, target, "Scan_0034.pdf");
  const invoice = await upload(page, target, "Rechnung_Mueller_Heizung.pdf");
  await write(page, "house-invoices:write:house-invoice:update", {
    id,
    version: 1,
    changes: { anhaenge: [kept, scan, invoice] },
  });
  await removeInForm(page, id, invoice);
  await signIn(page, INVOICE_ADMIN);
  await removeInForm(page, id, scan);
  return { id, kept, scan, invoice };
}

const editUrl = (id: string) => `/house-invoice-edit/${id}`;

async function removeInForm(page: Page, id: string, fileId: string): Promise<void> {
  await page.goto(editUrl(id));
  await page
    .locator(`a[href*="${fileId}"]`)
    .locator("..")
    .getByRole("button", { name: "Entfernen" })
    .click();
  await page.getByTestId("render-edit-submit").click();
  await expect(page.locator(`[href*="/api/files/${fileId}"]`)).toHaveCount(0);
}

async function shoot(page: Page, name: string): Promise<void> {
  await page.evaluate(() => document.fonts.ready);
  await captureScreenshot(page, `${name}-1280`, { fit: "content" });
  await page.setViewportSize(PHONE);
  await captureScreenshot(page, `${name}-390`, { fit: "content" });
  await page.setViewportSize(DESKTOP);
}

const toggle = (page: Page, name: RegExp) => page.getByRole("button", { name });

test("clerk and administrator work with removed attachments", async ({ page }) => {
  const { id, scan, invoice } = await invoiceWithRemovedAttachments(page);

  await signIn(page, INVOICE_CLERK);
  await page.goto(editUrl(id));
  await expect(toggle(page, /2 entfernte Dateien anzeigen/)).toBeVisible();
  await shoot(page, "a-zugeklappt");

  await toggle(page, /2 entfernte Dateien anzeigen/).click();
  await expect(page.getByText(`von ${INVOICE_CLERK.name} ·`).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Endgültig löschen" })).toHaveCount(0);
  await expect(page.getByText(/^Wird nicht automatisch gelöscht, solange/)).toHaveCount(2);
  await expect(page.getByText(/Wird am .* endgültig gelöscht/)).toHaveCount(0);
  await expect(toggle(page, /Entfernte Dateien ausblenden/)).toBeVisible();
  await shoot(page, "b-sachbearbeitung");
  const [viewed] = await Promise.all([
    page
      .context()
      .waitForEvent("response", (r) => r.url().includes(`/api/files/${invoice}/deleted`)),
    page.getByTestId(`removed-file-${invoice}`).getByRole("link", { name: "Ansehen" }).click(),
  ]);
  expect(viewed.status()).toBe(200);
  expect(viewed.headers()["content-type"]).toContain("application/pdf");

  await signIn(page, INVOICE_ADMIN);
  await page.goto(editUrl(id));
  await toggle(page, /2 entfernte Dateien anzeigen/).click();
  await expect(page.getByRole("button", { name: "Endgültig löschen" })).toHaveCount(2);
  await shoot(page, "c-admin");

  await page
    .getByTestId(`removed-file-${invoice}`)
    .getByRole("button", { name: "Endgültig löschen" })
    .click();
  await page.getByRole("textbox", { name: /Begründung/ }).fill(PURGE_REASON);
  await expect(page.getByText(/muss aufbewahrt werden/)).toBeVisible();
  await expect(page.getByText(/Eintrag „Heizungswartung Lindenstraße 14“/)).toBeVisible();
  await shoot(page, "d-loeschen");
  await page.getByRole("button", { name: "Abbrechen" }).click();

  await signIn(page, INVOICE_CLERK);
  await page.goto(editUrl(id));
  await toggle(page, /2 entfernte Dateien anzeigen/).click();
  await page
    .getByTestId(`removed-file-${invoice}`)
    .getByRole("button", { name: "Wiederherstellen" })
    .click();
  await expect(
    page.getByText("„Rechnung_Mueller_Heizung.pdf“ ist wieder da", { exact: true }),
  ).toBeVisible();
  await expect(page.locator(`[href*="/api/files/${invoice}"]`).first()).toBeVisible();
  await expect(page.getByTestId(`removed-file-${invoice}`)).toHaveCount(0);
  // The toast is what picture e shows, so no settle wait that could outlast it.
  await captureScreenshot(page, "e-wiederhergestellt-1280", { fit: "fullPage" });
  await page.setViewportSize(PHONE);
  await captureScreenshot(page, "e-wiederhergestellt-390", { fit: "fullPage" });
  await page.setViewportSize(DESKTOP);

  await signIn(page, INVOICE_ADMIN);
  await page.goto(editUrl(id));
  await toggle(page, /1 entfernte Datei anzeigen/).click();
  await page
    .getByTestId(`removed-file-${scan}`)
    .getByRole("button", { name: "Endgültig löschen" })
    .click();
  await page.getByRole("textbox", { name: /Begründung/ }).fill(PURGE_REASON);
  await page.getByTestId("purge-file-dialog-confirm").click();
  await expect(
    page.getByText("„Scan_0034.pdf“ ist endgültig gelöscht", { exact: true }),
  ).toBeVisible();
  await expect(page.getByTestId("removed-files")).toHaveCount(0);
  await captureScreenshot(page, "h-geloescht-1280", { fit: "fullPage" });
  await page.setViewportSize(PHONE);
  await captureScreenshot(page, "h-geloescht-390", { fit: "fullPage" });
  await page.setViewportSize(DESKTOP);
  expect((await page.request.get(`/api/files/${scan}/deleted`)).status()).toBe(404);
  expect((await page.request.get(`/api/files/${scan}`)).status()).toBe(404);

  await page.goto(editUrl(id));
  await toggle(page, /^Verwaltung$/).click();
  await page.getByRole("link", { name: "Ereignisprotokoll" }).click();
  await expect(page.getByText("Datei endgültig gelöscht").first()).toBeVisible();
  // Record and reason are fields of the event's details, which the row opens.
  await page.getByRole("row", { name: /Datei endgültig gelöscht/ }).click();
  await expect(page.getByText("Rechnung: Heizungswartung Lindenstraße 14")).toBeVisible();
  await expect(page.getByText(PURGE_REASON).first()).toBeVisible();
  await expect(page.getByText(/^Hochgeladen am .* · /)).toBeVisible();
  await shoot(page, "g-protokoll");
});

test("an occupied single field blocks restoring", async ({ page }) => {
  await signIn(page, INVOICE_CLERK);
  const id = await write(page, "house-invoices:write:house-quote:create", {
    titel: "Dachreparatur Kastanienallee 12",
  });
  const target = { entityType: "house-quote", entityId: id, fieldName: "angebot" };
  const first = await upload(page, target, "Scan_0034.pdf");
  await write(page, "house-invoices:write:house-quote:update", {
    id,
    version: 1,
    changes: { angebot: first },
  });
  const second = await upload(page, target, "Angebot_Dachdecker_Jansen.pdf");
  await write(page, "house-invoices:write:house-quote:update", {
    id,
    version: 2,
    changes: { angebot: second },
  });

  await page.goto(`/house-quote-edit/${id}`);
  await toggle(page, /1 entfernte Datei anzeigen/).click();
  await expect(page.getByRole("button", { name: "Wiederherstellen" })).toBeDisabled();
  await expect(page.getByText(/^Hier passt nur eine Datei\..*30 Tage lang/)).toBeVisible();
  await expect(page.getByText(/Wird am .* endgültig gelöscht/)).toBeVisible();
  await shoot(page, "f-feld-belegt");
});

// @runtime test
// The support desk's two flows: search an address, read its history and lift the block; hold a
// kind of mail and let the waiting ones go out.

import { expect, boundaryGuardedTest as test } from "@cosmicdrift/kumiko-testing/e2e";
import {
  PLATFORM_ADMIN_EMAIL,
  PLATFORM_ADMIN_PASSWORD,
  TENANT_ADMIN_EMAIL,
} from "../src/app/auth-constants";
import { loginAs } from "./_helpers/login";

test.use({ locale: "de-DE" });
test.describe.configure({ mode: "serial" });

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

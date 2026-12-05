import { describe, expect, test } from "bun:test";
import { type Context, Hono } from "hono";
import { consentTexts, submitMessageFor } from "../consumer-protection/consent-text.ts";
import { terminationReceiptTemplate } from "../consumer-protection/mail-notifications.ts";
import { terminationReceiptVariables } from "../consumer-protection/termination-mail.ts";
import { createContractTerminationRoutes } from "../consumer-protection/termination-pages.ts";
import { terminationTexts } from "../consumer-protection/termination-texts.ts";

const INFORMAL_PRONOUN = /\b(du|dich|dir|dein\w*|deine\w*)\b|Bitte prüfe\b|Schreib uns/i;

async function germanFormHtml(addressForm?: "formal"): Promise<string> {
  const routes = createContractTerminationRoutes(addressForm ? { addressForm } : {});
  const form = routes.find((route) => route.method === "GET" && route.path === "/legal/kuendigen");
  if (!form) throw new Error("german form route missing");
  const app = new Hono();
  // The form route reads only the request, never the deps.
  app.get(form.path, form.handler as (c: Context) => Response | Promise<Response>);
  const response = await app.request(form.path);
  return response.text();
}

describe("formal address form", () => {
  test("German form page has no du forms with addressForm formal", async () => {
    const html = await germanFormHtml("formal");
    expect(html).toContain("Sie brauchen dafür kein Kundenkonto");
    expect(html).toContain("Das genaue Datum bestätigen wir Ihnen per E-Mail");
    expect(html).toContain("Nur nötig, wenn Sie mehrere Verträge bei uns haben.");
    expect(html).toContain("(nur bei außerordentlicher Kündigung nötig)");
    expect(html).toContain('data-kumiko-page-step="form"');
    expect(html).not.toMatch(INFORMAL_PRONOUN);
  });

  test("German form page keeps the du wording without the option", async () => {
    const html = await germanFormHtml();
    expect(html).toContain("Du brauchst dafür kein Kundenkonto");
    expect(html).toContain("Das genaue Datum bestätigen wir dir per E-Mail");
    expect(html).toContain("Nur nötig, wenn du mehrere Verträge bei uns hast.");
  });

  test("receipt subject and body have no du forms when formal", () => {
    const args = {
      locale: "de",
      requestId: "r1",
      receivedAtIso: "2026-12-04T10:00:00Z",
      declaration: { declarationType: "termination", terminationKind: "ordinary" },
      operatorEmail: "ops@example.com",
    } as const;
    const formal = terminationReceiptVariables({ ...args, addressForm: "formal" });
    expect(formal.subject).toBe("Eingangsbestätigung Ihrer Kündigung");
    const body = terminationReceiptTemplate("formal")["de"]?.body ?? "";
    expect(body).toContain("Ihrer Erklärung");
    expect(body).not.toMatch(INFORMAL_PRONOUN);
    const withEnd = terminationReceiptVariables({
      ...args,
      contractEndsAtIso: "2026-11-02T00:00:00Z",
    });
    expect(withEnd.details.at(-1)?.text).toStartWith("Vertragsende: ");
    expect(
      terminationReceiptVariables(args)
        .details.map((row) => row.text)
        .join(),
    ).not.toContain("Vertragsende");
    expect(terminationReceiptVariables(args).subject).toBe("Eingangsbestätigung deiner Kündigung");
    expect(terminationReceiptTemplate()["de"]?.body).toContain("deiner Erklärung");
  });

  test("consent submit messages and English are selected correctly", () => {
    expect(submitMessageFor("de", "subscription", "formal")).toContain("bis Sie es kündigen");
    expect(submitMessageFor("de", "subscription")).toContain("bis du es kündigst");
    expect(consentTexts("en", "formal")).toBe(consentTexts("en"));
    expect(terminationTexts("en", "formal")).toBe(terminationTexts("en"));
  });
});

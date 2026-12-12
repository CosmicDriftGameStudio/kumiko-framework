// consumerProtection.addressForm "formal" alone (no option on the routes) drives both the public
// page and the receipt mail of a declaration sent through it, through real HTTP.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { createInMemoryTransport } from "../../channel-email/index.ts";
import { seedNotificationTemplates } from "../../template-resolver/seeding.ts";
import { createContractTerminationRoutes } from "../consumer-protection/termination-pages.ts";
import { createTerminationTestStack } from "./termination-stack.ts";

const emailTransport = createInMemoryTransport();
const DECLARANT_EMAIL = "formal-declarant@example.com";
let stack: TestStack;

beforeAll(async () => {
  stack = await createTerminationTestStack({
    emailTransport,
    consumerProtection: {
      termsTextBlock: "billing-terms",
      vatNote: { de: "Preise inkl. USt.", en: "Prices include VAT." },
      operatorEmail: "billing@example.com",
      addressForm: "formal",
      legalLinks: {
        terms: "/legal/terms",
        withdrawal: "/legal/withdrawal",
        privacy: "https://example.com/privacy",
      },
    },
    routes: createContractTerminationRoutes(),
    anonymousAccess: { defaultTenantId: "00000000-0000-4000-8000-000000008110" },
    queueNameSuffix: "termination-address-form",
  });
  await seedNotificationTemplates(stack.db, stack.registry);
});

afterAll(async () => {
  await stack.cleanup();
});

describe("formal address form through the public page", () => {
  test("the form page follows consumerProtection.addressForm without a route option", async () => {
    const res = await stack.app.request("/legal/kuendigen", {}, "10.9.7.2");
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("Sie brauchen dafür kein Kundenkonto");
    expect(html).not.toContain("Du brauchst dafür kein Kundenkonto");
  });

  test("the receipt subject and body address the declarant with Sie", async () => {
    const res = await stack.app.request(
      "/legal/kuendigen",
      {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          declarationType: "termination",
          terminationKind: "ordinary",
          name: "Frau Formal",
          email: DECLARANT_EMAIL,
          step: "confirm",
        }).toString(),
      },
      "10.9.7.1",
    );
    expect(res.status).toBe(200);
    await stack.drainJobs();

    const mail = emailTransport.sent.find((m) => m.to === DECLARANT_EMAIL);
    expect(mail?.subject).toBe("Eingangsbestätigung Ihrer Kündigung");
    expect(mail?.html).toContain("Ihrer Erklärung");
    expect(mail?.html).not.toContain("deiner Erklärung");
  });
});

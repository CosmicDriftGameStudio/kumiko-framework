// § 356a withdrawal button: the public termination page opens with the declaration type
// preselected through `?type=`. Real HTTP against the mounted page routes.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { createInMemoryTransport } from "../../channel-email/index.ts";
import { seedNotificationTemplates } from "../../template-resolver/seeding.ts";
import {
  createContractTerminationRoutes,
  terminationPagePath,
} from "../consumer-protection/termination-pages.ts";
import { terminationTexts } from "../consumer-protection/termination-texts.ts";
import { createTerminationTestStack } from "./termination-stack.ts";

const OPERATOR_EMAIL = "billing@example.com";
const emailTransport = createInMemoryTransport();
let stack: TestStack;
let ipCounter = 0;

beforeAll(async () => {
  stack = await createTerminationTestStack({
    emailTransport,
    consumerProtection: {
      termsTextBlock: "billing-terms",
      vatNote: { de: "Preise inkl. USt.", en: "Prices include VAT." },
      operatorEmail: OPERATOR_EMAIL,
      legalLinks: {
        terms: "/legal/terms",
        withdrawal: "/legal/withdrawal",
        privacy: "https://example.com/privacy",
      },
    },
    routes: createContractTerminationRoutes(),
    anonymousAccess: { defaultTenantId: "00000000-0000-4000-8000-000000008100" },
    queueNameSuffix: "termination-preselect",
  });
  await seedNotificationTemplates(stack.db, stack.registry);
});

afterAll(async () => {
  await stack.cleanup();
});

function nextClientIp(): string {
  ipCounter += 1;
  return `10.9.${Math.floor(ipCounter / 250)}.${(ipCounter % 250) + 1}`;
}

function checkedRadio(html: string, name: string): string | undefined {
  return new RegExp(`<input type="radio" name="${name}" value="([^"]+)" checked>`).exec(html)?.[1];
}

describe("termination page preselection", () => {
  test.each([
    ["/legal/kuendigen?type=withdrawal", "withdrawal", "Vertrag widerrufen"],
    ["/legal/cancel?type=withdrawal", "withdrawal", "Withdraw from your contract"],
    ["/legal/kuendigen?type=termination", "termination", "Vertrag kündigen oder widerrufen"],
    ["/legal/kuendigen?type=bogus", "termination", "Vertrag kündigen oder widerrufen"],
    ["/legal/cancel", "termination", "Terminate or withdraw from your contract"],
  ])("GET %s preselects %s and shows %s", async (path, checked, title) => {
    const res = await stack.app.request(path, {}, nextClientIp());
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(checkedRadio(html, "declarationType")).toBe(checked);
    expect(html).toContain(`<div class="${checked}-only"><h1>${title}</h1>`);
    expect(html).toContain(`<title>${title}`);
  });

  test("terminationPagePath builds the preselecting link and falls back to the default path", () => {
    expect(terminationPagePath("de", { declarationType: "withdrawal" })).toBe(
      "/legal/kuendigen?type=withdrawal",
    );
    expect(terminationPagePath("en", { paths: { en: "/x/cancel" } })).toBe("/x/cancel");
  });

  test("a rejected withdrawal declaration keeps the withdrawal heading", async () => {
    const res = await stack.app.request(
      "/legal/kuendigen",
      {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          declarationType: "withdrawal",
          terminationKind: "ordinary",
          name: "",
          email: "page@example.com",
          step: "review",
        }).toString(),
      },
      nextClientIp(),
    );
    expect(res.status).toBe(400);
    const html = await res.text();
    expect(html).toContain('<div class="withdrawal-only"><h1>Vertrag widerrufen</h1>');
    expect(checkedRadio(html, "declarationType")).toBe("withdrawal");
  });

  test("the declaration type radio switches heading and lead through the same CSS selector", async () => {
    const res = await stack.app.request("/legal/kuendigen?type=withdrawal", {}, nextClientIp());
    const html = await res.text();
    const withdrawalChecked = 'body:has(input[name="declarationType"][value="withdrawal"]:checked)';
    expect(html).toContain(`${withdrawalChecked} .termination-only{display:none}`);
    expect(html).toContain(
      'body:not(:has(input[name="declarationType"][value="withdrawal"]:checked)) .withdrawal-only{display:none}',
    );
    expect(html).toContain(
      '<div class="termination-only"><h1>Vertrag kündigen oder widerrufen</h1>',
    );
    expect(html).toContain('<div class="withdrawal-only"><h1>Vertrag widerrufen</h1>');
  });

  test.each([
    ["/legal/kuendigen", "termination", "withdrawal-only"],
    ["/legal/kuendigen?type=withdrawal", "withdrawal", "termination-only"],
  ])("GET %s hides the other variant without :has() support", async (path, type, hiddenClass) => {
    const res = await stack.app.request(path, {}, nextClientIp());
    const html = await res.text();
    expect(html).toContain(`<div class="decl-${type}">`);
    const css =
      [...html.matchAll(/<style>(.*?)<\/style>/gs)].find((m) => m[1]?.includes(".decl-"))?.[1] ??
      "";
    const withoutHasSupport = css.replace(/@supports selector\(:has\(a\)\)\{.*\}$/s, "");
    expect(withoutHasSupport).toContain(`.decl-${type} .${hiddenClass}`);
    expect(withoutHasSupport).toContain("{display:none}");
    expect(withoutHasSupport).not.toContain(":has(");
  });

  test("a rejected termination declaration keeps the termination heading as the visible variant", async () => {
    const res = await stack.app.request(
      "/legal/kuendigen",
      {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          declarationType: "termination",
          terminationKind: "ordinary",
          name: "",
          email: "page@example.com",
          step: "edit",
        }).toString(),
      },
      nextClientIp(),
    );
    const html = await res.text();
    expect(checkedRadio(html, "declarationType")).toBe("termination");
    expect(html).toContain(
      '<div class="termination-only"><h1>Vertrag kündigen oder widerrufen</h1>',
    );
    expect(html).toContain("<title>Vertrag kündigen oder widerrufen");
  });

  describe("a withdrawal carries no termination kind", () => {
    const texts = terminationTexts("de", "informal");
    const withdrawalFields = {
      declarationType: "withdrawal",
      terminationKind: "extraordinary",
      name: "Wanda Widerruf",
      email: "withdrawal-page@example.com",
      reason: "reason-needle-9921",
    };

    async function post(fields: Record<string, string>): Promise<Response> {
      return stack.app.request(
        "/legal/kuendigen",
        {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams(fields).toString(),
        },
        nextClientIp(),
      );
    }

    test("the form hides kind, earliest-date sentence and reason while withdrawal is checked", async () => {
      const res = await stack.app.request("/legal/kuendigen?type=withdrawal", {}, nextClientIp());
      const html = await res.text();
      expect(html).toContain(
        'body:has(input[name="declarationType"][value="withdrawal"]:checked) .termination-only{display:none}',
      );
      expect(html).toContain('data-kumiko-field-group="terminationKind" class="termination-only"');
      expect(html).toContain('data-kumiko-field-group="reason" class="termination-only"');
    });

    test("the review page shows neither kind nor reason and hands on neutral values", async () => {
      const res = await post({ ...withdrawalFields, step: "review" });
      expect(res.status).toBe(200);
      const html = await res.text();
      expect(html).not.toContain(texts.terminationKind);
      expect(html).not.toContain(texts.terminationKindLabel.ordinary);
      expect(html).not.toContain(texts.terminationKindLabel.extraordinary);
      expect(html).not.toContain("reason-needle-9921");
      expect(html).toContain('<input type="hidden" name="terminationKind" value="ordinary">');
    });

    test("the receipt mail names no termination kind", async () => {
      const res = await post({ ...withdrawalFields, step: "confirm" });
      expect(res.status).toBe(200);
      await stack.drainJobs();
      const mail = emailTransport.sent.find((m) => m.to === withdrawalFields.email);
      expect(mail).toBeDefined();
      const html = mail?.html ?? "";
      expect(html).toContain(texts.declarationTypeLabel.withdrawal);
      expect(html).not.toContain(texts.terminationKind);
      expect(html).not.toContain(texts.terminationKindLabel.ordinary);
      expect(html).not.toContain(texts.terminationKindLabel.extraordinary);
      expect(html).not.toContain("reason-needle-9921");

      const operatorMail = emailTransport.sent.find((m) => m.to === OPERATOR_EMAIL);
      expect(operatorMail).toBeDefined();
      const operatorHtml = operatorMail?.html ?? "";
      expect(operatorHtml).toContain(withdrawalFields.email);
      expect(operatorHtml).not.toContain(texts.terminationKind);
      expect(operatorHtml).not.toContain(texts.terminationKindLabel.ordinary);
      expect(operatorHtml).not.toContain(texts.terminationKindLabel.extraordinary);
      expect(operatorHtml).not.toContain("reason-needle-9921");
    });

    test("a re-rendered form keeps kind and reason typed before the declarant chose withdrawal", async () => {
      const res = await post({ ...withdrawalFields, email: "not-an-email" });
      expect(res.status).toBe(400);
      const html = await res.text();
      expect(checkedRadio(html, "declarationType")).toBe("withdrawal");
      expect(checkedRadio(html, "terminationKind")).toBe("extraordinary");
      expect(html).toContain("reason-needle-9921</textarea>");
    });
  });
});

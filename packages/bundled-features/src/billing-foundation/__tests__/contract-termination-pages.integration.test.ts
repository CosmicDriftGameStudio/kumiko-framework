// § 312k pages without JavaScript: form, review, result, and the layout an app puts around them.

import { describe, expect, test } from "bun:test";
import {
  type ContractTerminationRoutesOptions,
  terminationPagePath,
} from "../consumer-protection/termination-pages.ts";
import { terminationTexts } from "../consumer-protection/termination-texts.ts";
import {
  DECLARATION,
  hostAccess,
  htmlOf,
  newEmail,
  newIp,
  RECEIVED,
  requestIdIn,
  terminationSuite,
} from "./termination-stack.ts";

const HOSTILE = {
  declarationType: "termination",
  terminationKind: "extraordinary",
  name: "<script>alert(1)</script>",
  customerReference: '"><img src=x onerror=alert(2)>',
  contractReference: '"><img src=y onerror=alert(4)>',
  reason: "<script>alert(3)</script> because",
};
const PATHS = { de: "/legal/kuendigen/", en: "/termination" };
const LAYOUT_MARKER = "<!--test-layout-->";
const echoLayout: ContractTerminationRoutesOptions["wrapLayout"] = (page) => {
  const alternates = JSON.stringify(page.alternates);
  const attributes = `data-lang="${page.lang}" data-slug="${page.slug}"`;
  return `${LAYOUT_MARKER}<html ${attributes} data-alternates='${alternates}'><body>${page.bodyHtml}</body></html>`;
};

const shop = terminationSuite();
const formalShop = terminationSuite({ consumerProtection: { addressForm: "formal" } });
const TENANT_HOST = "tenant-a.example.com";
const onTenantHost = { headers: { host: TENANT_HOST } };
const layoutShop = terminationSuite({
  anonymousAccess: hostAccess(TENANT_HOST, crypto.randomUUID()),
  pages: { paths: PATHS, wrapLayout: echoLayout },
});

const htmlAt = async (path: string) => htmlOf(await shop.page(path));
const checkedRadio = (html: string, name: string) =>
  new RegExp(`<input type="radio" name="${name}" value="([^"]+)" checked>`).exec(html)?.[1];

describe("the form", () => {
  test.each([
    [
      "/legal/kuendigen",
      "Vertrag kündigen oder widerrufen",
      "(nur bei außerordentlicher Kündigung nötig)",
      "Nur nötig, wenn du mehrere",
      "Abrechnungszeitraums",
    ],
    [
      "/legal/cancel",
      "Terminate or withdraw from your contract",
      "(only needed for an extraordinary termination)",
      "Only needed if you have more",
      "billing period",
    ],
  ])(
    "at %s explains its fields and cannot be framed",
    async (path, title, kindHint, contractHint, periodHint) => {
      const response = await shop.page(path);
      expect(response.headers.get("content-type")).toContain("text/html");
      expect(response.headers.get("x-frame-options")).toBe("DENY");
      const csp = response.headers.get("content-security-policy") ?? "";
      const directives = csp.split(";").map((directive) => directive.trim());
      const limits = directives.filter((directive) => /^(form-action|frame-anc)/.test(directive));
      expect(limits.sort()).toEqual(["form-action 'self'", "frame-ancestors 'none'"]);
      expect(directives).toContain("default-src 'none'");

      const html = await htmlOf(response);
      const fields = ["email", "declarationType", "contractReference"];
      const expected = [
        title,
        kindHint,
        contractHint,
        periodHint,
        ...fields.map((field) => `name="${field}"`),
      ];
      for (const part of [...expected, 'data-kumiko-page-step="form"']) {
        expect(html).toContain(part);
      }
    },
  );

  test.each([
    ["/legal/kuendigen/", "/legal/kuendigen"],
    ["/legal/cancel/", "/legal/cancel"],
    ["/legal/kuendigen/?utm=1", "/legal/kuendigen?utm=1"],
  ])("at %s redirects to %s", async (from, to) => {
    for (const method of ["GET", "HEAD"]) {
      const response = await shop.request(from, { method });
      expect(response.status).toBe(301);
      expect(response.headers.get("location")).toBe(to);
    }
  });

  test("is only accepted at the configured path", async () => {
    const { status } = await shop.postForm("/legal/kuendigen/", {});
    expect([200, 301]).not.toContain(status);
  });

  test("follows the configured form of address, as the receipt does", async () => {
    const html = await htmlOf(await formalShop.page("/legal/kuendigen"));
    expect(html).toContain("Sie brauchen dafür kein Kundenkonto");
    expect(html).not.toContain("Du brauchst dafür kein Kundenkonto");

    const email = newEmail();
    const fields = { ...DECLARATION, email, step: "confirm" };
    await htmlOf(await formalShop.postForm("/legal/kuendigen", fields));
    await formalShop.stack.drainJobs();
    const [mail] = formalShop.mailsTo(email);
    expect(mail?.subject).toBe("Eingangsbestätigung Ihrer Kündigung");
    expect(mail?.html).toContain("Ihrer Erklärung");
    expect(mail?.html).not.toContain("deiner Erklärung");
  });
});

describe("the steps after the form", () => {
  const send = (path: string, change: Record<string, string>) =>
    shop.postForm(path, { ...HOSTILE, email: newEmail(), ...change });

  test.each([
    ["/legal/kuendigen", "Jetzt kündigen"],
    ["/legal/cancel", "Cancel now"],
  ])("review at %s shows the values escaped", async (path, button) => {
    const html = await htmlOf(await send(path, { step: "review" }));
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).toContain(button);
    expect(html).toContain('data-kumiko-page-step="review"');
    expect(html).not.toMatch(/<script>alert|<img src=[xy]/);
  });

  test("review in English names the contract", async () => {
    expect(await htmlOf(await send("/legal/cancel", { step: "review" }))).toContain("Contract");
  });

  test("invalid input shows the form again with what is missing", async () => {
    const fields = { reason: "", email: "not-an-email", step: "review" };
    const html = await htmlOf(await send("/legal/kuendigen", fields), 400);
    expect(html).toContain("Bitte gib eine gültige E-Mail-Adresse an.");
    expect(html).toContain("außerordentlichen Kündigung ist eine Begründung nötig");
    expect(html).not.toContain("<script>alert");
  });

  test("confirm shows time of receipt and request id; the mail repeats no input", async () => {
    const email = newEmail();
    const html = await htmlOf(await send("/legal/kuendigen", { email, step: "confirm" }));
    expect(requestIdIn(html)).toBeString();
    expect(html).toContain(RECEIVED);
    expect(html).toMatch(/Eingegangen am: <strong>[^<]+\d{2}:\d{2}:\d{2}/);
    expect(html).toContain('data-kumiko-page-step="result"');
    await shop.stack.drainJobs();
    expect(shop.mailsTo(email)).toHaveLength(1);
    expect(shop.mailsTo(email)[0]?.html).not.toMatch(/alert\([14]\)/);
  });
});

describe("the declaration type", () => {
  const TERMINATION_HEADING =
    '<div class="termination-only"><h1>Vertrag kündigen oder widerrufen</h1>';
  const WITHDRAWAL_HEADING = '<div class="withdrawal-only"><h1>Vertrag widerrufen</h1>';
  const WITHDRAWAL_CHECKED = ':has(input[name="declarationType"][value="withdrawal"]:checked)';

  test.each([
    ["/legal/kuendigen?type=withdrawal", "withdrawal", "Vertrag widerrufen"],
    ["/legal/cancel?type=withdrawal", "withdrawal", "Withdraw from your contract"],
    ["/legal/kuendigen?type=termination", "termination", "Vertrag kündigen oder widerrufen"],
    ["/legal/kuendigen?type=bogus", "termination", "Vertrag kündigen oder widerrufen"],
    ["/legal/cancel", "termination", "Terminate or withdraw from your contract"],
  ])("at %s starts as %s", async (path, type, title) => {
    const html = await htmlAt(path);
    expect(checkedRadio(html, "declarationType")).toBe(type);
    expect(html).toContain(`<div class="${type}-only"><h1>${title}</h1>`);
    expect(html).toContain(`<title>${title}`);
  });

  test("can be linked", () => {
    const link = terminationPagePath("de", { declarationType: "withdrawal" });
    expect(link).toBe("/legal/kuendigen?type=withdrawal");
    expect(terminationPagePath("en", { paths: { en: "/x/cancel" } })).toBe("/x/cancel");
  });

  test.each([
    ["withdrawal", "review", 400, WITHDRAWAL_HEADING, "<title>Vertrag widerrufen"],
    ["termination", "edit", 200, TERMINATION_HEADING, "<title>Vertrag kündigen oder widerrufen"],
  ])("%s stays chosen on a form shown again", async (type, step, status, heading, title) => {
    const fields = { ...DECLARATION, declarationType: type, name: "", email: newEmail(), step };
    const html = await htmlOf(await shop.postForm("/legal/kuendigen", fields), status);
    expect(checkedRadio(html, "declarationType")).toBe(type);
    expect(html).toContain(heading);
    expect(html).toContain(title);
  });

  test("switches headings and fields by CSS alone", async () => {
    const html = await htmlAt("/legal/kuendigen?type=withdrawal");
    for (const part of [
      `body${WITHDRAWAL_CHECKED} .termination-only{display:none}`,
      `body:not(${WITHDRAWAL_CHECKED}) .withdrawal-only{display:none}`,
      TERMINATION_HEADING,
      WITHDRAWAL_HEADING,
      'data-kumiko-field-group="terminationKind" class="termination-only"',
      'data-kumiko-field-group="reason" class="termination-only"',
    ]) {
      expect(html).toContain(part);
    }
  });

  test.each([
    ["/legal/kuendigen", "termination", "withdrawal-only"],
    ["/legal/kuendigen?type=withdrawal", "withdrawal", "termination-only"],
  ])("at %s hides the other one in browsers without :has()", async (path, type, hidden) => {
    const html = await htmlAt(path);
    expect(html).toContain(`<div class="decl-${type}">`);
    const styles = [...html.matchAll(/<style>(.*?)<\/style>/gs)].map(([, css = ""]) => css);
    const fallback = styles
      .find((css) => css.includes(".decl-"))
      ?.replace(/@supports selector\(:has\(a\)\)\{.*\}$/s, "");
    expect(fallback).toContain(`.decl-${type} .${hidden}`);
    expect(fallback).toContain("{display:none}");
    expect(fallback).not.toContain(":has(");
  });

  describe("withdrawal, chosen after kind and reason were filled in", () => {
    const texts = terminationTexts("de", "informal");
    const REASON = "reason-needle-9921";
    const withdrawal = (change: Record<string, string>) => ({
      ...DECLARATION,
      declarationType: "withdrawal",
      terminationKind: "extraordinary",
      reason: REASON,
      ...change,
    });
    const expectNoKindOrReason = (html = "") => {
      const { ordinary, extraordinary } = texts.terminationKindLabel;
      for (const part of [texts.terminationKind, ordinary, extraordinary, REASON]) {
        expect(html).not.toContain(part);
      }
    };

    test("drops both from review, receipt and operator mail", async () => {
      const email = newEmail();
      const fields = withdrawal({ email, step: "review" });
      const review = await htmlOf(await shop.postForm("/legal/kuendigen", fields));
      expectNoKindOrReason(review);
      expect(review).toContain('<input type="hidden" name="terminationKind" value="ordinary">');

      await htmlOf(await shop.postForm("/legal/kuendigen", { ...fields, step: "confirm" }));
      await shop.stack.drainJobs();
      const [receipt] = shop.mailsTo(email);
      expect(receipt?.html).toContain(texts.declarationTypeLabel.withdrawal);
      expectNoKindOrReason(receipt?.html);
      const [notice] = shop.operatorMails();
      expect(notice?.html).toContain(email);
      expectNoKindOrReason(notice?.html);
    });

    test("keeps both on a form shown again", async () => {
      const fields = withdrawal({ email: "not-an-email" });
      const html = await htmlOf(await shop.postForm("/legal/kuendigen", fields), 400);
      expect(checkedRadio(html, "declarationType")).toBe("withdrawal");
      expect(checkedRadio(html, "terminationKind")).toBe("extraordinary");
      expect(html).toContain(`${REASON}</textarea>`);
    });
  });
});

describe("with an app's layout and paths", () => {
  const send = (path: string, step: string, caller = {}) => {
    const fields = { ...DECLARATION, email: newEmail(), step };
    return layoutShop.postForm(path, fields, { ...onTenantHost, ...caller });
  };
  const inLayout = async (response: Response, lang: string, status = 200) => {
    const html = await htmlOf(response, status);
    expect(html).toStartWith(LAYOUT_MARKER);
    expect(html).toContain(`data-lang="${lang}"`);
    expect(html).toContain('data-slug="contract-termination"');
    expect(html).toContain(`data-alternates='${JSON.stringify(PATHS)}'`);
    expect(html).toContain('<div data-kumiko-page="contract-termination" data-kumiko-page-step="');
    return html;
  };

  test("every page is inside the layout", async () => {
    const form = await inLayout(await layoutShop.page(PATHS.de, onTenantHost), "de");
    expect(form).toContain('data-kumiko-form="contract-termination"');
    expect(form).toContain('data-kumiko-field-group="email"');
    const review = await inLayout(await send(PATHS.en, "review"), "en");
    expect(review).toContain("data-kumiko-review-table");
    expect(review).toContain('data-kumiko-button="confirm"');
    await inLayout(await send(PATHS.de, "confirm"), "de");
    const elsewhere = { headers: { host: "platform.example.com" } };
    await inLayout(await send(PATHS.de, "confirm", elsewhere), "de", 400);
  });

  test("so is the page after too many confirmations", async () => {
    const caller = { ip: newIp() };
    for (const _accepted of Array(5)) await htmlOf(await send(PATHS.en, "confirm", caller));
    const limited = await inLayout(await send(PATHS.en, "confirm", caller), "en", 429);
    expect(limited).toContain("Too many requests");
  });

  test("the headers are those of the pages without a layout", async () => {
    const own = await layoutShop.page(PATHS.en, onTenantHost);
    const standard = await shop.page("/legal/cancel");
    for (const name of [
      "content-security-policy",
      "x-frame-options",
      "cache-control",
      "content-type",
    ]) {
      expect(own.headers.get(name)).toBe(standard.headers.get(name));
    }
    expect(own.headers.get("x-frame-options")).toBe("DENY");
    expect(own.headers.get("cache-control")).toBe("no-store");
    expect(own.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
    expect(await htmlOf(own)).toContain(LAYOUT_MARKER);
    expect(await htmlOf(standard)).not.toContain(LAYOUT_MARKER);
  });

  test.each([
    ["/legal/kuendigen", "/legal/kuendigen/"],
    ["/termination/?x=1", "/termination?x=1"],
  ])("%s redirects to %s", async (from, to) => {
    for (const method of ["GET", "HEAD"]) {
      const response = await layoutShop.request(from, { method }, onTenantHost);
      expect(response.status).toBe(301);
      expect(response.headers.get("location")).toBe(to);
    }
  });
});

// The renderer reads locale, currency, tenant name and branding through the real config accessor;
// the values are stored through the normal config write handler.
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import type { ConfigAccessor } from "@cosmicdrift/kumiko-framework/engine";
import { createLogger, setProcessLogger } from "@cosmicdrift/kumiko-framework/logging";
import { TENANT_TIMEZONE_CONFIG_KEY } from "@cosmicdrift/kumiko-framework/pipeline";
import { localeDe } from "@cosmicdrift/kumiko-locale-de";
import { storedTenant } from "../../__tests__/account-stage.ts";
import { BRANDING_QN } from "../../branding/constants.ts";
import { layout } from "../../template-resolver/__tests__/template-stage.ts";
import { TenantSettingsConfig } from "../../tenant-settings/index.ts";
import { readDocumentFormat, readTenantName } from "../document-kit.ts";
import { INVOICE, mailSuite } from "./mail-stage.ts";

localeDe();

const ACCENT = "#ab12cd";
const UNSUBSCRIBE = { unsubscribeUrl: "https://demo.example/unsub?t=1" };
const invoice = { slug: INVOICE, variables: { total: 123456, due: "2026-03-05" } };

describe("a mail with the tenant's config", () => {
  const FALLBACK_SITE_URL = "https://fallback.muster.example/status";
  let tenantWithoutSiteUrl: string | undefined;
  const { as, adminWith, render, renderDraft } = mailSuite({
    branded: {
      footer: ({ locale }) => ({
        text: "Sent via Demo <Platform>",
        imprint: {
          label: locale.startsWith("de") ? "Impressum" : "Imprint",
          url: "https://demo.example/impressum",
        },
        privacy: { label: "Datenschutz", url: "javascript:alert(1)" },
      }),
      brandSuffix: () => "Status",
      siteUrl: ({ ctx }) => (ctx.tenantId === tenantWithoutSiteUrl ? FALLBACK_SITE_URL : null),
    },
  });
  const ofMuster = (values: object = {}) =>
    adminWith({ [BRANDING_QN.title]: "Muster AG", [BRANDING_QN.accentColor]: ACCENT, ...values });

  test("takes currency, name and accent from it, date and number format from the German template", async () => {
    const { user } = await ofMuster({
      [TenantSettingsConfig.locale]: "en",
      [TenantSettingsConfig.currency]: "CHF",
    });
    const { html } = await render(user.tenantId, invoice);
    for (const part of ["CHF", "1.234,56", "5. März 2026", 'lang="de"', ACCENT]) {
      expect(html).toContain(part);
    }
    expect(html).not.toContain("Mar 5, 2026");
    // Once in the body and at least once in the brand row above it.
    expect(html.split("Muster AG").length).toBeGreaterThan(2);
  });

  test("falls back to the feature defaults, not to another tenant's values", async () => {
    await ofMuster({ [TenantSettingsConfig.currency]: "CHF" });
    const { html } = await render(as().user.tenantId, invoice);
    for (const foreign of ["CHF", "Muster AG", ACCENT]) expect(html).not.toContain(foreign);
    expect(html).toContain("1.234,56\u00a0€");
  });

  test("carries the escaped text and the safe links of the footer resolver, no unsafe link", async () => {
    const { html } = await render(as().user.tenantId, invoice);
    expect(html).toContain("Sent via Demo &lt;Platform&gt;");
    expect(html).toContain('href="https://demo.example/impressum"');
    expect(html).toContain("Impressum");
    expect(html).not.toContain("javascript:");
  });

  test("shows chip, tone, steps, brand row and card footer from template and branding", async () => {
    const { user } = await ofMuster({ [BRANDING_QN.siteUrl]: "https://status.muster.example" });
    const steps = [
      '<div data-steps="stage"><span data-step="investigating">Untersucht</span>',
      '<span data-step="identified">Identifiziert</span>',
      '<span data-step="resolved">Behoben</span></div>',
    ].join("");
    const { html } = await renderDraft(
      user.tenantId,
      `<h1><span data-variable="title"></span></h1>${steps}<p>Text</p>`,
      {
        subject: "{{title}}",
        headerChip: "{{eventLabel}}",
        tone: "{{tone}}",
        footerNote: "Du erhältst diese Mail, weil du <Acme> abonniert hast.",
      },
      {
        ...UNSUBSCRIBE,
        variables: {
          stage: "identified",
          eventLabel: "Neuer Incident <A&B>",
          tone: "warning",
          title: "API langsam",
        },
      },
    );
    for (const part of [
      "Neuer Incident &lt;A&amp;B&gt;</span>",
      "background-color:#F2B53A",
      ">M</span>",
      ">Status</span>",
      "weil du &lt;Acme&gt; abonniert hast.",
      'href="https://status.muster.example"',
      ">status.muster.example</a>",
      ">Diese E-Mails abbestellen</a>",
    ]) {
      expect(html).toContain(part);
    }
    expect(html).not.toContain("&amp;amp;");
    expect(html).not.toContain("<A&B>");
    expect(html).toMatch(/font-size:30px[^"]*">API langsam<\/h1>/);
    expect(html.match(/border-radius:2px;background-color:#F2B53A/g)).toHaveLength(2);
    expect(html.indexOf("Diese E-Mails abbestellen")).toBeLessThan(html.indexOf("Sent via Demo"));
  });

  test("shows the logo address of the branding in the brand row at 28px and in a body logo image", async () => {
    const logoUrl = "https://cdn.muster.example/logo.png";
    const { user } = await adminWith({ [BRANDING_QN.logoUrl]: logoUrl });
    const body = '<p>Hallo</p><p><img data-resource="logo" alt="Logo"></p>';
    const { html, attachments } = await renderDraft(user.tenantId, body);
    expect(html).toContain(`<img src="${logoUrl}" alt="" height="28"`);
    expect(html.split(`src="${logoUrl}"`)).toHaveLength(3);
    expect(attachments ?? []).toHaveLength(0);
  });

  test("links the site the resolver supplies when the branding has none", async () => {
    const { tenantId } = as().user;
    tenantWithoutSiteUrl = tenantId;
    const { html } = await renderDraft(tenantId, "<p>Hallo</p>");
    expect(html).toContain(`href="${FALLBACK_SITE_URL}"`);
    expect(html).toContain(">fallback.muster.example</a>");
  });

  test("keeps only the unsubscribe link in the card footer without any site URL", async () => {
    const { html } = await renderDraft(as().user.tenantId, "<p>Hallo</p>", {}, UNSUBSCRIBE);
    expect(html).not.toContain('href=""');
    expect(html).toContain(">Diese E-Mails abbestellen</a>");
    expect(html).not.toMatch(/·\s*<a[^>]*>Diese E-Mails abbestellen/);
    expect(html).not.toContain("<img");
  });

  test("draws the accent line of a tenant layout only on request and keeps the platform footer", async () => {
    const { user, save } = await ofMuster();
    const saveLayout = (accentLine: "branding" | "none") =>
      save(
        layout("mail-layout", "default", {
          content: "<div data-header><p>Kopf</p></div><div data-content></div>",
          meta: { accentLine },
          status: "active",
        }),
      );
    await saveLayout("none");
    const plain = await render(user.tenantId, invoice);
    await saveLayout("branding");
    const accented = await render(user.tenantId, invoice);
    expect(plain.html).not.toContain(ACCENT);
    expect(accented.html).toContain(ACCENT);
    for (const { html } of [plain, accented]) {
      expect(html).toContain("Kopf");
      expect(html).toContain('href="https://demo.example/impressum"');
    }
  });
});

// Mails the platform sends itself run under the system tenant.
describe("the platform brand", () => {
  const platform = {
    title: "Plattform Status",
    accentColor: "#7a3cff",
    logoUrl: "https://plattform.example/logo.png",
  };
  const defaultAccentColor = "#a3195b";
  const { as, inSystemTenant, stack, plugin, contextFor, configure, renderDraft } = mailSuite({
    branded: { platformBrand: platform, defaultAccentColor },
  });
  const systemTenantId = inSystemTenant.user.tenantId;
  const systemAdmin = as({ ...inSystemTenant.user, roles: ["TenantAdmin"] }).user;

  /** A mail with a button, and the look of the pages behind its links. */
  async function lookOf(tenantId: typeof systemTenantId) {
    const variables = { url: "https://demo.example/go" };
    const body = '<p>Hallo</p><p><a data-button href="{{url}}">Los</a></p>';
    const { html } = await renderDraft(tenantId, body, {}, { variables });
    const chrome = await plugin().readMailChrome?.({ locale: "de" }, contextFor(tenantId));
    return { html, chrome };
  }

  test("gives title, logo and accent to the system tenant's brand row, button and pages", async () => {
    const { html, chrome } = await lookOf(systemTenantId);
    expect(html).toContain(`>${platform.title}</span>`);
    expect(html).toContain(`<img src="${platform.logoUrl}"`);
    expect(html).toMatch(
      new RegExp(`background-color:${platform.accentColor};color:#ffffff[^>]*>Los`),
    );
    expect(chrome).toMatchObject({
      tenantName: platform.title,
      accentColor: platform.accentColor,
      logoUrl: platform.logoUrl,
    });
  });

  test("never reaches an ordinary tenant", async () => {
    const { html, chrome } = await lookOf(as().user.tenantId);
    expect(html).toContain(">Los</a>");
    expect(html).not.toContain(platform.title);
    expect(html).not.toContain(platform.accentColor);
    expect(html).not.toContain(platform.logoUrl);
    expect(chrome?.tenantName).toBe("");
    expect(chrome?.accentColor).toBe(defaultAccentColor);
  });

  test.each([
    ["the platform", {}, platform.title],
    ["an explicit appName", { appName: "Meine App" }, "Meine App"],
  ])("a mail speaks as %s", async (_who, variables, name) => {
    const body = '<p>Willkommen bei <span data-variable="appName"></span></p>';
    const { html } = await renderDraft(systemTenantId, body, {}, { variables });
    expect(html).toContain(`Willkommen bei ${name}`);
  });

  describe("beside branding stored for the system tenant", () => {
    const stored = { title: "Gespeicherte Marke", accentColor: "#0a7d4f" };
    beforeAll(() =>
      configure(systemAdmin, {
        [BRANDING_QN.title]: stored.title,
        [BRANDING_QN.accentColor]: stored.accentColor,
      }),
    );
    afterAll(async () => {
      for (const key of [BRANDING_QN.title, BRANDING_QN.accentColor]) {
        const setting = { key, scope: "tenant" };
        await stack.http.writeOk("config:write:reset", setting, systemAdmin);
      }
    });

    test("gives way to it", async () => {
      const { html, chrome } = await lookOf(systemTenantId);
      expect(html).toContain(`>${stored.title}</span>`);
      expect(html).toMatch(
        new RegExp(`background-color:${stored.accentColor};color:#ffffff[^>]*>Los`),
      );
      expect(html).not.toContain(platform.title);
      expect(html).not.toContain(platform.accentColor);
      expect(chrome).toMatchObject({ tenantName: stored.title, accentColor: stored.accentColor });
    });
  });
});

describe("without branding mounted", () => {
  const { as, stack, contextFor } = mailSuite({ tenants: true });
  afterEach(() => setProcessLogger(null));

  test("the tenant record's name is used, an unknown tenant has none", async () => {
    const tenantId = await storedTenant(stack, "Muster AG");
    expect(await readTenantName(contextFor(tenantId))).toBe("Muster AG");
    expect(await readTenantName(contextFor(as().user.tenantId))).toBe("");
  });

  const zoneIn = async (zone: string) => {
    const config = (async (key: string) =>
      key === TENANT_TIMEZONE_CONFIG_KEY ? zone : undefined) as ConfigAccessor;
    const format = await readDocumentFormat({ ...contextFor(as().user.tenantId), config }, "de");
    return format.timeZone;
  };

  test("the tenant's IANA zone is taken, an invalid one is logged and ignored", async () => {
    expect(await zoneIn("Europe/Berlin")).toBe("Europe/Berlin");

    const logged: string[] = [];
    const write = (chunk: string) => logged.push(chunk);
    setProcessLogger(createLogger({ destination: { write } }));
    expect(await zoneIn("Mars/Olympus")).toBeUndefined();
    expect(logged.join()).toContain("Mars/Olympus");
  });
});

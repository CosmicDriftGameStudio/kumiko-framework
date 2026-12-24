import { describe, expect, test } from "bun:test";
import { createSystemUser } from "@cosmicdrift/kumiko-framework/engine";
import { userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import {
  BRANDING_QN,
  createBrandingCssFeature,
  createBrandingFeature,
} from "../../branding/index.ts";
import { pagesForSuite } from "./pages-stage.ts";

describe("branding of a public page", () => {
  const { stack, seed, visit, set, setOutcome, tokens } = pagesForSuite();

  test("shows on the pages of its own tenant only", async () => {
    const [acme, other] = [userOfNewTenant(), userOfNewTenant()];
    await seed(acme, "about");
    await seed(other, "about");
    await set(acme, BRANDING_QN.accentColor, "#ff8800");
    await set(acme, BRANDING_QN.logoUrl, "https://cdn-a.example.com/logo.png");
    await set(acme, BRANDING_QN.title, "Acme A");
    await set(acme, BRANDING_QN.layoutPreset, "wide");
    await set(acme, BRANDING_QN.description, "Acme status and docs");
    await set(other, BRANDING_QN.accentColor, "#0033cc");

    const { html } = await visit(acme.tenantId, "about");
    expect(html).toContain('<style id="tenant-theme">');
    expect(html).toContain("--accent:#ff8800");
    expect(html).toContain("--page-max-width:1100px");
    expect(html).toContain('src="https://cdn-a.example.com/logo.png"');
    expect(html).toContain("Acme A");
    // The page has no description of its own, so the one of the site stands in.
    expect(html).toContain('<meta name="description" content="Acme status and docs">');

    const { html: otherHtml } = await visit(other.tenantId, "about");
    expect(otherHtml).toContain("--accent:#0033cc");
    expect(otherHtml).not.toMatch(/#ff8800|cdn-a\.example\.com|Acme/);
  });

  test.each([
    ["an accent color that smuggles CSS", BRANDING_QN.accentColor, "red; } body{display:none}"],
    ["a logo without https", BRANDING_QN.logoUrl, "http://insecure.example.com/logo.png"],
    ["a title over 200 characters", BRANDING_QN.title, "x".repeat(201)],
  ])("refuses %s", async (_name, key, value) => {
    const outcome = await setOutcome(userOfNewTenant(), key, value);
    expect(outcome).toBe("400 validation_error invalid_format");
  });

  test("lets a set value be cleared", async () => {
    const admin = userOfNewTenant();
    await set(admin, BRANDING_QN.siteUrl, "https://acme.test");
    expect((await tokens(admin)).siteUrl).toBe("https://acme.test");
    await set(admin, BRANDING_QN.siteUrl, "");
    expect((await tokens(admin)).siteUrl).toBe("");
  });

  test("can be provisioned by the system user for one tenant", async () => {
    const [admin, other] = [userOfNewTenant(), userOfNewTenant()];
    // The identity and command path of `ctx.systemWriteAs`.
    const written = await stack.dispatcher.write(
      "config:write:set",
      { key: BRANDING_QN.title, value: "Provisioned by system" },
      createSystemUser(admin.tenantId),
    );
    expect(written.isSuccess).toBe(true);
    expect((await tokens(admin)).title).toBe("Provisioned by system");
    expect((await tokens(other)).title).toBe("");
  });

  test("has no custom CSS key unless the app allows it", async () => {
    const payload = { key: BRANDING_QN.customCss, value: ".x { color: red; }" };
    const error = await stack.http.writeErr("config:write:set", payload, userOfNewTenant());
    expect(error).toMatchObject({
      code: "not_found",
      httpStatus: 404,
      i18nKey: "config.errors.unknownKey",
    });
  });
});

describe("custom CSS of a public page", () => {
  const styled = userOfNewTenant();
  const switchedOff = userOfNewTenant();
  const branding = createBrandingFeature({ allowCustomCss: true });
  const { seed, visit, set, tokens } = pagesForSuite({
    branding,
    extraFeatures: [createBrandingCssFeature()],
    effectiveFeatures: (tenantId) => {
      const features = new Set(["config", "branding", "managed-pages"]);
      return tenantId === switchedOff.tenantId ? features : features.add("branding-css");
    },
  });

  test("applies inside the content of the page, which clips it", async () => {
    await seed(styled, "about");
    await set(styled, BRANDING_QN.customCss, ".note { color: rebeccapurple; }");
    expect((await tokens(styled)).customCss).toContain(".note");

    const { html } = await visit(styled.tenantId, "about");
    expect(html).toContain("<style data-tenant-css>");
    expect(html).toContain("[data-tenant-content] .note");
    expect(html).toContain("color: rebeccapurple");
    expect(html).toContain("<main data-tenant-content>");
    expect(html).toContain("[data-tenant-content]{position:relative;isolation:isolate}");
    expect(html).toContain("[data-tenant-content]{overflow:hidden}");
  });

  test("loses its attacks when rendered, the stored value may contain them", async () => {
    const admin = userOfNewTenant();
    await seed(admin, "about");
    const attack = ".evil { position: fixed; top: 0; } @import url('http://evil.test');";
    await set(admin, BRANDING_QN.customCss, `.ok { color: red; } ${attack}`);
    const { html } = await visit(admin.tenantId, "about");
    expect(html).not.toMatch(/position: fixed|@import|evil\.test/);
    expect(html).toContain("[data-tenant-content] .ok");
    expect(html).toContain("color: red");
  });

  test("stays out while the feature is switched off for the tenant", async () => {
    await seed(switchedOff, "about");
    await set(switchedOff, BRANDING_QN.customCss, ".note { color: red; }");
    const { status, html } = await visit(switchedOff.tenantId, "about");
    expect(status).toBe(200);
    expect(html).not.toContain("<style data-tenant-css>");
    expect(html).not.toContain("[data-tenant-content] .note");
    // Clipping would cut wide content of pages without tenant CSS.
    expect(html).not.toContain("overflow:hidden");
  });

  test("has a field in the settings form", () => {
    expect(JSON.stringify(branding.screens["branding-settings"])).toContain(BRANDING_QN.customCss);
  });
});

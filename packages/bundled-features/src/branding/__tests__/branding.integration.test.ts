import { describe, expect, test } from "bun:test";
import {
  createTenantConfig,
  defineFeature,
  type Registry,
  type SessionUser,
} from "@cosmicdrift/kumiko-framework/engine";
import { userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import type { TestStack } from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { configStackForSuite } from "../../config/__tests__/config-stage.ts";
import { ConfigHandlers } from "../../config/web/constants.ts";
import { readBrandingAccentColor, readTenantName } from "../../renderer-mail-html/document-kit.ts";
import {
  BRANDING_QN,
  BRANDING_TOKENS_QUERY_QN,
  type BrandingTokens,
  createBrandingCssFeature,
  createBrandingFeature,
  readBranding,
  readBrandingText,
} from "../index.ts";
import { LEGACY_BRANDING_QN } from "../legacy-fallback.ts";

type ServerRead = {
  readonly exported: BrandingTokens;
  readonly exportedTitle: string;
  readonly mailAccent: string | undefined;
  readonly mailTenantName: string;
};

/** Reads branding through `ctx.config` alone, as the package export and the mail renderer do. */
const serverReader = (registry: () => Registry) =>
  defineFeature("branding-reader", (r) => {
    r.requires({ features: ["config", "branding"] });
    r.queryHandler({
      name: "read",
      schema: z.object({}),
      access: { roles: ["TenantAdmin"] },
      handler: async (_query, { config, db, user }): Promise<ServerRead> => {
        const renderer = {
          db,
          registry: registry(),
          tenantId: user.tenantId,
          ...(config !== undefined && { config }),
        };
        return {
          exported: await readBranding(config),
          exportedTitle: await readBrandingText(config, "title"),
          mailAccent: await readBrandingAccentColor(renderer),
          mailTenantName: await readTenantName(renderer),
        };
      },
    });
  });

// Stand-in for managed-pages from before the move, the only way to store rows under its keys.
const legacyKeyHolder = defineFeature("managed-pages", (r) => {
  r.requires({ features: ["config"] });
  r.config({
    keys: {
      brandingTitle: createTenantConfig("text", { default: "" }),
      brandingAccentColor: createTenantConfig("text", { default: "" }),
      brandingLayoutPreset: createTenantConfig("text", { default: "" }),
    },
  });
});

const tokensOf = (stack: TestStack, user: SessionUser) =>
  stack.http.queryOk<BrandingTokens>(BRANDING_TOKENS_QUERY_QN, {}, user);
const serverReadOf = (stack: TestStack, user: SessionUser) =>
  stack.http.queryOk<ServerRead>("branding-reader:query:read", {}, user);

describe("without managed-pages", () => {
  const { stack, set, setOutcome } = configStackForSuite([
    createBrandingFeature(),
    serverReader(() => stack.registry),
  ]);

  test("what a tenant admin sets reaches every reader of that tenant and no other", async () => {
    const admin = userOfNewTenant();
    await set(admin, BRANDING_QN.title, "Acme A");
    await set(admin, BRANDING_QN.accentColor, "#ff8800");
    await set(admin, BRANDING_QN.layoutPreset, "wide");

    const branding = { title: "Acme A", accentColor: "#ff8800", layoutPreset: "wide" };
    expect(await tokensOf(stack, admin)).toMatchObject(branding);
    expect(await serverReadOf(stack, admin)).toMatchObject({
      exported: { ...branding, customCss: "" },
      exportedTitle: "Acme A",
      mailAccent: "#ff8800",
      mailTenantName: "Acme A",
    });

    const other = userOfNewTenant();
    const defaults = { title: "", accentColor: "", layoutPreset: "centered" };
    expect(await tokensOf(stack, other)).toMatchObject(defaults);
    expect((await serverReadOf(stack, other)).exported).toMatchObject(defaults);
  });

  test("an accent color that is no hex color is refused", async () => {
    const outcome = await setOutcome(userOfNewTenant(), BRANDING_QN.accentColor, "red");
    expect(outcome).toBe("400 validation_error invalid_format");
  });

  test("custom CSS has no key unless the app allows it", async () => {
    const css = { key: BRANDING_QN.customCss, value: ".x { color: red; }" };
    const refusal = await stack.http.writeErr(ConfigHandlers.set, css, userOfNewTenant());
    expect(refusal).toMatchObject({ code: "not_found", i18nKey: "config.errors.unknownKey" });
  });
});

describe("custom CSS the app allows", () => {
  const withToggle = userOfNewTenant();
  const { stack, set } = configStackForSuite(
    [createBrandingFeature({ allowCustomCss: true }), createBrandingCssFeature()],
    {
      effectiveFeatures: (tenantId) =>
        new Set([
          "config",
          "branding",
          ...(tenantId === withToggle.tenantId ? ["branding-css"] : []),
        ]),
    },
  );

  test.each([
    ["is in the tokens of a tenant with the toggle", withToggle, ".note { color: red; }"],
    ["stays out of the tokens of a tenant without it", userOfNewTenant(), ""],
  ])("%s", async (_name, admin, shown) => {
    await set(admin, BRANDING_QN.customCss, ".note { color: red; }");
    expect((await tokensOf(stack, admin)).customCss).toBe(shown);
  });
});

describe("branding stored under the old managed-pages keys", () => {
  const { stack, set, values } = configStackForSuite([
    createBrandingFeature(),
    legacyKeyHolder,
    serverReader(() => stack.registry),
  ]);

  test("still reaches every reader of its tenant and no other", async () => {
    const admin = userOfNewTenant();
    await set(admin, LEGACY_BRANDING_QN.title, "Legacy A");
    await set(admin, LEGACY_BRANDING_QN.accentColor, "#333333");

    const branding = { title: "Legacy A", accentColor: "#333333", layoutPreset: "centered" };
    expect(await tokensOf(stack, admin)).toMatchObject(branding);
    expect(await serverReadOf(stack, admin)).toMatchObject({
      exported: branding,
      exportedTitle: "Legacy A",
      mailAccent: "#333333",
      mailTenantName: "Legacy A",
    });
    expect((await tokensOf(stack, userOfNewTenant())).title).toBe("");
  });

  test("gives way to a value under the new key", async () => {
    const admin = userOfNewTenant();
    await set(admin, LEGACY_BRANDING_QN.accentColor, "#111111");
    await set(admin, BRANDING_QN.accentColor, "#222222");
    expect((await tokensOf(stack, admin)).accentColor).toBe("#222222");
    expect(await serverReadOf(stack, admin)).toMatchObject({
      exported: { accentColor: "#222222" },
      mailAccent: "#222222",
    });
  });

  test("shows in the settings form until the form saves a value, even an empty one", async () => {
    const admin = userOfNewTenant();
    await set(admin, LEGACY_BRANDING_QN.title, "Legacy Title");
    await set(admin, LEGACY_BRANDING_QN.layoutPreset, "wide");
    const { title, accentColor, layoutPreset } = BRANDING_QN;
    const form = () => values(admin, { keys: [title, accentColor, layoutPreset] });

    expect(await form()).toMatchObject({
      [title]: { value: "Legacy Title" },
      [layoutPreset]: { value: "wide" },
      [accentColor]: { value: "" },
    });
    expect((await tokensOf(stack, admin)).title).toBe("Legacy Title");

    for (const saved of ["New Title", ""]) {
      await set(admin, title, saved, "tenant");
      expect((await form())[title]?.value).toBe(saved);
      expect((await tokensOf(stack, admin)).title).toBe(saved);
    }
  });
});

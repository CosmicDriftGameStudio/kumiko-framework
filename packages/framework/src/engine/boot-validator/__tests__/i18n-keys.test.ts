import { describe, expect, test } from "bun:test";
import type { ConfigEditScreenDefinition } from "@cosmicdrift/kumiko-types/screen";
import * as z from "zod";
import {
  findRequiredLocaleGaps,
  findTranslationLocaleGaps,
} from "../../../i18n/required-surface-keys.ts";
import { SETTINGS_HUB_I18N } from "../../../i18n/settings-hub-keys.ts";
import { listScreen, stubQuery, stubWrite, textEntity } from "../../__tests__/boot-fixtures.ts";
import { buildConfigFeatureSchema } from "../../build-config-feature-schema.ts";
import { access, createTenantConfig } from "../../config-helpers.ts";
import { defineFeature } from "../../define-feature.ts";
import { i18nKey } from "../../i18n-key.ts";
import { createRegistry } from "../../registry.ts";
import { isFieldsEditSection } from "../../screen-helpers.ts";
import { BootValidationError } from "../boot-rule.ts";
import { validateBoot } from "../index.ts";

const en = (texts: Record<string, string>) =>
  Object.fromEntries(Object.entries(texts).map(([key, text]) => [key, { en: text }]));

// TenantAdmin is no elevated role, so such a key yields one tenant screen and no system cascade.
const adminText = (title: string, extra: { default?: string; group?: string } = {}) =>
  createTenantConfig("text", { write: access.roles("TenantAdmin"), mask: { title }, ...extra });

function bootError(features: Parameters<typeof validateBoot>[0]): BootValidationError | undefined {
  try {
    validateBoot(features);
  } catch (e) {
    if (!(e instanceof BootValidationError)) throw e;
    return e;
  }
  return undefined;
}

// Every masked config key makes the generated hub require these audience labels,
// whichever feature owns the key.
const configHub = defineFeature("config", (r) => {
  r.translations({
    keys: en({
      "config.settings.title": "Settings",
      "config.settings.system": "Platform",
      "config.settings.tenant": "Tenant",
      "config.settings.user": "Personal",
      "config.settings.audience.system": "Applies to every tenant.",
      "config.settings.audience.tenant": "Applies to this tenant.",
      "config.settings.audience.user": "Only applies to you.",
    }),
  });
});

// The generator labels nav and section with the dot-form `${feature}.settings`, which a
// colon-only isI18nKey check would drop from the required keys.
describe("validateI18nSurfaceKeys — generated dot-form label for the Settings Hub", () => {
  const billingFeature = (texts: Record<string, string>) =>
    defineFeature("billing", (r) => {
      r.config({ keys: { apiKey: adminText("billing.api-key") } });
      r.translations({ keys: en(texts) });
    });
  const BASE = {
    "billing.api-key": "API Key",
    "screen:billing-tenant.title": "Billing Settings",
  };

  test("generated nav label 'billing.settings' left untranslated fails boot", () => {
    expect(() => validateBoot([configHub, billingFeature(BASE)])).toThrow(
      /Settings-Hub: required translation key missing: "billing\.settings"/,
    );
  });

  test("a missing feature key does not hide a missing settings-hub key", () => {
    const billing = defineFeature("billing", (r) => {
      r.entity(textEntity("invoice", ["title"], "Invoices"));
      r.screen(
        listScreen("invoice-list", "invoice", ["title"], {
          defaultSort: { field: "title", dir: "asc" },
        }),
      );
      r.config({ keys: { apiKey: adminText("billing.api-key") } });
      r.translations({ keys: en({ "billing.api-key": "API Key" }) });
    });

    const ruleIds = bootError([configHub, billing])?.violations.map((v) => v.ruleId);
    expect(ruleIds).toContain("i18n/missing-feature-key");
    expect(ruleIds).toContain("i18n/missing-settings-hub-key");
  });

  test("translating the generated dot-form label lets boot pass", () => {
    const billing = billingFeature({ ...BASE, "billing.settings": "Billing Settings" });
    expect(() => validateBoot([configHub, billing])).not.toThrow();
  });

  test("group namespace ≠ feature name: blank translation key satisfies hub label", () => {
    const billing = defineFeature("billing", (r) => {
      r.config({
        keys: { apiKey: adminText("billing.api-key", { group: "tenant-settings" }) },
      });
      r.translations({
        keys: en({
          "billing.api-key": "API Key",
          "screen:tenant-settings-tenant.title": "Tenant Settings",
          "tenant-settings.settings": "Tenant Settings",
        }),
      });
    });
    expect(() => validateBoot([configHub, billing])).not.toThrow();
  });
});

// The `group`-namespace path is left out here: it requires an unsatisfiable `${group}.settings`
// key for a namespace without a matching feature (open bug).
describe("validateI18nSurfaceKeys — scoped label fallback for elevated write roles", () => {
  test("an elevated write role gives two scopes: system nav uses the override, tenant not", () => {
    const ops = defineFeature("ops", (r) => {
      r.config({
        keys: {
          // the elevated SystemAdmin write role cascades "ops" into the system audience too
          maintenanceMode: createTenantConfig("boolean", {
            write: access.roles("TenantAdmin", "SystemAdmin"),
            mask: { title: "ops.maintenance-mode" },
          }),
        },
      });
      r.translations({
        keys: en({
          "ops.maintenance-mode": "Maintenance Mode",
          "screen:ops-tenant.title": "Ops Settings",
          "screen:ops-system.title": "Ops Settings (Platform)",
          "ops.settings": "Ops",
          "ops.settings.system": "Ops (Platform Cascade)",
        }),
      });
    });

    const schema = buildConfigFeatureSchema(createRegistry([configHub, ops]));
    expect(schema.navs.find((n) => n.id === "ops-system")?.label).toBe("ops.settings.system");
    expect(schema.navs.find((n) => n.id === "ops-tenant")?.label).toBe("ops.settings");

    expect(() => validateBoot([configHub, ops])).not.toThrow();
  });
});

// validateBoot never reads a section description, so only the generated schema shows the gate.
describe("validateI18nSurfaceKeys — gated configEdit section description", () => {
  function reportingSection(extra: Record<string, string>) {
    const reporting = defineFeature("reporting", (r) => {
      r.config({
        keys: {
          retentionDays: createTenantConfig("number", {
            write: access.roles("TenantAdmin"),
            mask: { title: "reporting.retention-days" },
          }),
        },
      });
      r.translations({
        keys: en({
          "reporting.retention-days": "Retention (days)",
          "screen:reporting-tenant.title": "Reporting Settings",
          "reporting.settings": "Reporting",
          ...extra,
        }),
      });
    });
    const schema = buildConfigFeatureSchema(createRegistry([configHub, reporting]));
    const screen = schema.screens.find(
      (s): s is ConfigEditScreenDefinition => s.type === "configEdit",
    );
    if (screen === undefined) throw new Error("expected a generated configEdit screen");
    const section = screen.layout.sections[0];
    if (section === undefined || !isFieldsEditSection(section)) {
      throw new Error("expected a fields section");
    }
    return section;
  }

  test("'reporting.settings.description' is used when declared, else the audience sentence", () => {
    const declared = reportingSection({
      "reporting.settings.description": "Configure how long reports are kept.",
    });
    expect(declared.description).toBe("reporting.settings.description");
    expect(reportingSection({}).description).toBe("config.settings.audience.tenant");
  });
});

// An unmarked dot-form label may be literal text ("actions.open"), so only i18nKey() requires it.
describe("validateI18nSurfaceKeys — explicit i18nKey() dot-form opt-in", () => {
  const navFeature = (label: string, texts: Record<string, string> = {}) =>
    defineFeature("fw2313boot", (r) => {
      r.nav({ id: "home", label });
      r.translations({ keys: en(texts) });
    });

  test("i18nKey()-marked dot-form label without a translation fails boot naming the key", () => {
    expect(() => validateBoot([navFeature(i18nKey("fw2313.boot.optin.nav"))])).toThrow(
      /required translation key missing: "fw2313\.boot\.optin\.nav"/,
    );
  });

  test("i18nKey()-marked dot-form label with a translation passes boot", () => {
    const key = "fw2313.boot.optin.nav.translated";
    expect(() => validateBoot([navFeature(i18nKey(key), { [key]: "Home" })])).not.toThrow();
  });

  test("unmarked literal dot-form label never fails boot", () => {
    expect(() => validateBoot([navFeature("fw2313.boot.never-marked.literal")])).not.toThrow();
  });
});

// mask.title is an i18n key by contract, never literal text: no i18nKey() marker needed.
describe("validateI18nSurfaceKeys — mask.title is unconditionally required", () => {
  const maskedFeature = (texts: Record<string, string>) =>
    defineFeature("fw2313mask", (r) => {
      r.config({ keys: { apiKey: adminText("fw2313.boot.mask.title") } });
      r.translations({ keys: en(texts) });
    });

  test("masked config key without a mask.title translation fails boot", () => {
    expect(() => validateBoot([configHub, maskedFeature({})])).toThrow(
      /required translation key missing: "fw2313\.boot\.mask\.title"/,
    );
  });

  test("masked config key with a mask.title translation passes boot", () => {
    const feature = maskedFeature({
      "fw2313.boot.mask.title": "API Key",
      "screen:fw2313mask-tenant.title": "Settings",
      "fw2313mask.settings": "Settings",
    });
    expect(() => validateBoot([configHub, feature])).not.toThrow();
  });
});

describe("validateI18nSurfaceKeys — extension-selector settings dashboard", () => {
  const secretsMount = defineFeature("secrets", (r) => {
    r.writeHandler(
      stubWrite("set", {
        schema: z.object({ key: z.string(), value: z.string() }),
        access: { roles: ["TenantAdmin"] },
        data: null,
      }),
    );
  });
  const hubWithHint = defineFeature("config", (r) => {
    r.translations({ keys: SETTINGS_HUB_I18N });
  });
  const hubWithoutHint = defineFeature("config", (r) => {
    const { "config.settings.extensionSelectorHint": _hint, ...withoutHint } = SETTINGS_HUB_I18N;
    r.translations({ keys: withoutHint });
  });

  // Consumer-shaped: only the keys an app declared before the selector screen existed.
  const owner = defineFeature("mail-foundation", (r) => {
    r.translations({
      keys: en({
        "mail-foundation.settings": "Mail",
        "screen:mail-foundation-tenant.title": "Mail",
        "mail.provider": "Provider",
      }),
    });
    r.extendsRegistrar("mailTransport", { onRegister: () => undefined });
    const keys = r.config({ keys: { provider: adminText("mail.provider", { default: "" }) } });
    r.extensionSelector("mailTransport", keys.provider);
  });
  const smtp = defineFeature("mail-smtp", (r) => {
    r.requires({ features: ["mail-foundation"] });
    r.translations({
      keys: en({
        "mail-smtp.settings": "SMTP",
        "screen:mail-smtp-tenant.title": "SMTP",
        "smtp.host": "Host",
      }),
    });
    r.applyExtension({ name: "mailTransport", entity: "smtp" });
    r.config({ keys: { host: adminText("smtp.host", { default: "" }) } });
    r.secret({ name: "password", label: { en: "SMTP password" }, scope: "tenant" });
  });

  test("an app declaring only today's keys boots with the selector dashboard", () => {
    expect(() => validateBoot([hubWithHint, secretsMount, owner, smtp])).not.toThrow();
  });

  test("the dashboard hint key is required once a selector dashboard exists", () => {
    expect(() => validateBoot([hubWithoutHint, secretsMount, owner, smtp])).toThrow(
      /Settings-Hub: required translation key missing: "config\.settings\.extensionSelectorHint"/,
    );
  });
});

function featureWith(name: string, keys: Record<string, Record<string, unknown>>) {
  return defineFeature(name, (r) => {
    // Deliberately loose: the empty-string case is not expressible as a stricter type.
    r.translations({ keys: keys as Parameters<typeof r.translations>[0]["keys"] });
  });
}

const gap = (featureName: string, key: string, ...missingLocales: string[]) => ({
  featureName,
  key,
  missingLocales,
});

describe("translation locale consistency per feature", () => {
  test("a locale a sibling key carries but one key lacks fails boot naming all three", () => {
    const mixed = featureWith("mixed", { a: { en: "A", de: "A" }, b: { en: "B" } });
    expect(() => validateBoot([mixed])).toThrow(
      /\[i18n\] Feature "mixed": translation key "b" is missing locale\(s\) de\./,
    );
  });

  test("lists every gap in one error with sorted locales", () => {
    const mixed = featureWith("mixed", {
      a: { en: "A", de: "A", fr: "A" },
      b: { en: "B" },
      c: { de: "C", fr: "C" },
    });
    expect(findTranslationLocaleGaps([mixed])).toEqual([
      gap("mixed", "b", "de", "fr"),
      gap("mixed", "c", "en"),
    ]);
    expect(() => validateBoot([mixed])).toThrow(/key "b"[\s\S]*key "c"/);
  });

  test("complete, single-locale and plural entries do not fail", () => {
    const complete = featureWith("complete", {
      a: { en: "A", de: "A" },
      b: { en: { one: "one", other: "many" }, de: { one: "eins", other: "viele" } },
    });
    const englishOnly = featureWith("english-only", { a: { en: "A" }, b: { en: "B" } });
    expect(findTranslationLocaleGaps([complete, englishOnly])).toEqual([]);
    expect(() => validateBoot([complete, englishOnly])).not.toThrow();
  });

  test("a plural with a blank form counts as missing", () => {
    const blank = featureWith("blank", {
      a: { en: { one: "one", other: "many" }, de: { one: " ", other: "viele" } },
    });
    expect(findTranslationLocaleGaps([blank])).toEqual([gap("blank", "a", "de")]);
  });

  const items = { items: { en: { one: "1 item", other: "{count} items" } } };
  const localeEs = (one: string) =>
    featureWith("locale-es", {
      "shop:items.one": { es: one },
      "shop:items.other": { es: "{count} artículos" },
    });

  test("a locale package's flat plural keys cover the feature's plural key", () => {
    const shop = featureWith("shop", items);
    expect(findRequiredLocaleGaps([shop, localeEs("1 artículo")], ["en", "es"])).toEqual([]);
  });

  test("a blank flat plural form of a locale package leaves that locale missing", () => {
    const shop = featureWith("shop", items);
    expect(findRequiredLocaleGaps([shop, localeEs(" ")], ["en", "es"])).toEqual([
      gap("shop", "items", "es"),
    ]);
  });

  test("two regular features sharing a plain key do not cover each other", () => {
    const shop = featureWith("shop", { title: { en: "T" } });
    const blog = featureWith("blog", { title: { en: "T", de: "T" } });
    expect(findRequiredLocaleGaps([shop, blog], ["en", "de"])).toEqual([
      gap("shop", "title", "de"),
    ]);
  });

  test.each([
    ["an empty string", ""],
    ["a whitespace-only string", " "],
  ])("%s counts as missing", (_label, de) => {
    const blank = featureWith("blank", { a: { en: "A", de: "A" }, b: { en: "B", de } });
    expect(findTranslationLocaleGaps([blank])).toEqual([gap("blank", "b", "de")]);
  });
});

describe("requiredLocales", () => {
  test("a key without a required locale is a gap attributed to the defining feature", () => {
    const shop = featureWith("shop", { title: { en: "T", de: "T" } });
    expect(findRequiredLocaleGaps([shop], ["en", "de", "es"])).toEqual([
      gap("shop", "title", "es"),
    ]);
  });

  test("a locale package translating the full feature:key closes the gap", () => {
    const shop = featureWith("shop", { title: { en: "T" }, "other:x": { en: "X" } });
    const localeDe = featureWith("locale-de", { "shop:title": { de: "T" } });
    expect(findRequiredLocaleGaps([shop, localeDe], ["en", "de"])).toEqual([
      gap("shop", "other:x", "de"),
    ]);
    expect(findRequiredLocaleGaps([shop, localeDe], ["en"])).toEqual([]);
  });

  test.each([
    ["an empty string", ""],
    ["a whitespace-only string", "\n "],
  ])("%s counts as missing", (_label, de) => {
    const blank = featureWith("blank", { a: { en: "A", de } });
    expect(findRequiredLocaleGaps([blank], ["en", "de"])).toEqual([gap("blank", "a", "de")]);
  });

  test("validateBoot throws with requiredLocales and passes without", () => {
    const shop = featureWith("shop", { title: { en: "T" } });
    expect(() => validateBoot([shop], { requiredLocales: ["en", "de"] })).toThrow(
      /key "title" is missing required locale\(s\) de[\s\S]*locale package/,
    );
    expect(() => validateBoot([shop])).not.toThrow();
    expect(() => validateBoot([shop], { requiredLocales: ["en"] })).not.toThrow();
  });
});

describe("validateI18nSurfaceKeys — board-gap label fields", () => {
  const sortOptionsFeature = (translated: boolean) =>
    defineFeature("shopsort", (r) => {
      r.queryHandler(
        stubQuery("order:list", {
          schema: z.object({ sort: z.string().optional(), sortDirection: z.string().optional() }),
        }),
      );
      r.screen({
        id: "orders",
        type: "projectionList",
        query: "shopsort:query:order:list",
        columns: [{ field: "number", label: "shopsort:col:number" }],
        defaultSort: { field: "number", dir: "asc" },
        sortOptions: [{ field: "number", dir: "asc", label: "shopsort:sort:number" }],
      } as never);
      r.translations({
        keys: {
          "shopsort:col:number": { en: "Number" },
          "screen:orders.title": { en: "Orders" },
          ...(translated && { "shopsort:sort:number": { en: "Number" } }),
        },
      });
    });

  test("a sortOptions label without a translation fails boot naming the key", () => {
    expect(() => validateBoot([sortOptionsFeature(false)])).toThrow(
      /required translation key missing: "shopsort:sort:number"/,
    );
  });

  test("a translated sortOptions label does not trip the translation gate", () => {
    let message = "";
    try {
      validateBoot([sortOptionsFeature(true)]);
    } catch (e) {
      message = e instanceof Error ? e.message : String(e);
    }
    expect(message).not.toContain("shopsort:sort:number");
  });
});

describe("validateI18nSurfaceKeys: notification category texts", () => {
  const withCategory = (texts: Record<string, string>) =>
    defineFeature("shop", (r) => {
      r.notification({
        name: "quota",
        catalog: {
          kind: "notice",
          category: "quota",
          channels: { inApp: "on" },
          timeToLiveMinutes: 60,
        },
      });
      r.translations({ keys: en(texts) });
    });

  test("a catalog category without label and hint fails boot", () => {
    const error = bootError([withCategory({})]);
    expect(error?.violations.map((v) => v.ruleId)).toContain("i18n/missing-category-key");
    expect(error?.message).toContain("delivery.category.quota.label");
    expect(error?.message).toContain("delivery.category.quota.hint");
  });

  test("both texts let boot pass", () => {
    const feature = withCategory({
      "delivery.category.quota.label": "Quota",
      "delivery.category.quota.hint": "Warnings before a limit is reached.",
    });
    expect(() => validateBoot([feature])).not.toThrow();
  });
});

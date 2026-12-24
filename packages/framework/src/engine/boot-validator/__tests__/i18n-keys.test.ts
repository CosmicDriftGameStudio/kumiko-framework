import { describe, expect, test } from "bun:test";
import type { FeatureRegistrar } from "@cosmicdrift/kumiko-types/feature-registrar";
import type { ConfigEditScreenDefinition } from "@cosmicdrift/kumiko-types/screen";
import * as z from "zod";
import {
  findRequiredLocaleGaps,
  findTranslationLocaleGaps,
} from "../../../i18n/required-surface-keys.ts";
import { SETTINGS_HUB_I18N } from "../../../i18n/settings-hub-keys.ts";
import {
  listScreen,
  projectionList,
  ruleIdsOf,
  stubQuery,
  stubWrite,
  textEntity,
  violationsOf,
} from "../../__tests__/boot-fixtures.ts";
import { buildConfigFeatureSchema } from "../../build-config-feature-schema.ts";
import { access, createTenantConfig } from "../../config-helpers.ts";
import { defineFeature } from "../../define-feature.ts";
import { i18nKey } from "../../i18n-key.ts";
import { createRegistry } from "../../registry.ts";
import { isFieldsEditSection } from "../../screen-helpers.ts";
import type { FeatureDefinition } from "../../types/index.ts";
import { validateBoot } from "../index.ts";

const booting =
  (...features: FeatureDefinition[]) =>
  () =>
    validateBoot(features);

/** A feature with these English texts and whatever `setup` registers. */
const feature = (
  name: string,
  texts: Record<string, string>,
  setup: (r: FeatureRegistrar<string>) => void = () => {},
) =>
  defineFeature(name, (r) => {
    setup(r);
    const keys = Object.fromEntries(Object.entries(texts).map(([key, en]) => [key, { en }]));
    r.translations({ keys });
  });

// TenantAdmin is no elevated role, so such a key yields one tenant screen and no system cascade.
const adminText = (title: string, extra: { default?: string; group?: string } = {}) =>
  createTenantConfig("text", { write: access.roles("TenantAdmin"), mask: { title }, ...extra });

// Every masked config key makes the generated hub require these audience labels,
// whichever feature owns the key.
const configHub = feature("config", {
  "config.settings.title": "Settings",
  "config.settings.system": "Platform",
  "config.settings.tenant": "Tenant",
  "config.settings.user": "Personal",
  "config.settings.audience.system": "Applies to every tenant.",
  "config.settings.audience.tenant": "Applies to this tenant.",
  "config.settings.audience.user": "Only applies to you.",
});

// The generator labels nav and section with the dot-form `${feature}.settings`, which a
// colon-only isI18nKey check would drop from the required keys. mask.title is an i18n key
// by contract, never literal text: no i18nKey() marker needed.
describe("a masked config key in the Settings Hub", () => {
  const registerApiKey = (r: FeatureRegistrar<string>) => {
    r.config({ keys: { apiKey: adminText("billing.api-key") } });
  };
  const TEXTS = {
    "billing.api-key": "API Key",
    "screen:billing-tenant.title": "Billing Settings",
    "billing.settings": "Billing Settings",
  };

  test("boots once title, screen and generated nav label are translated", () => {
    expect(booting(configHub, feature("billing", TEXTS, registerApiKey))).not.toThrow();
  });

  test.each(["billing.settings", "billing.api-key"])("requires %p", (missing) => {
    const texts = Object.entries(TEXTS).filter(([key]) => key !== missing);
    const billing = feature("billing", Object.fromEntries(texts), registerApiKey);
    expect(booting(configHub, billing)).toThrow(
      `Settings-Hub: required translation key missing: "${missing}"`,
    );
  });

  test("a missing feature key does not hide a missing settings-hub key", () => {
    const billing = feature("billing", { "billing.api-key": "API Key" }, (r) => {
      registerApiKey(r);
      r.entity(textEntity("invoice", ["title"], "Invoices"));
      const defaultSort = { field: "title", dir: "asc" } as const;
      r.screen(listScreen("invoice-list", "invoice", ["title"], { defaultSort }));
    });
    const ruleIds = ruleIdsOf(booting(configHub, billing));
    expect(ruleIds).toContain("i18n/missing-feature-key");
    expect(ruleIds).toContain("i18n/missing-settings-hub-key");
  });

  test("a group other than the feature name takes the label from its own namespace", () => {
    const texts = {
      "billing.api-key": "API Key",
      "screen:tenant-settings-tenant.title": "Tenant Settings",
      "tenant-settings.settings": "Tenant Settings",
    };
    const billing = feature("billing", texts, (r) => {
      r.config({ keys: { apiKey: adminText("billing.api-key", { group: "tenant-settings" }) } });
    });
    expect(booting(configHub, billing)).not.toThrow();
  });
});

// The `group`-namespace path is left out here: it requires an unsatisfiable `${group}.settings`
// key for a namespace without a matching feature (open bug).
test("an elevated write role gives two scopes: system nav uses the override, tenant not", () => {
  const texts = {
    "ops.maintenance-mode": "Maintenance Mode",
    "screen:ops-tenant.title": "Ops Settings",
    "screen:ops-system.title": "Ops Settings (Platform)",
    "ops.settings": "Ops",
    "ops.settings.system": "Ops (Platform Cascade)",
  };
  const ops = feature("ops", texts, (r) => {
    // the elevated SystemAdmin write role cascades "ops" into the system audience too
    const write = access.roles("TenantAdmin", "SystemAdmin");
    const mask = { title: "ops.maintenance-mode" };
    r.config({ keys: { maintenanceMode: createTenantConfig("boolean", { write, mask }) } });
  });

  const { navs } = buildConfigFeatureSchema(createRegistry([configHub, ops]));
  expect(navs.find((nav) => nav.id === "ops-system")?.label).toBe("ops.settings.system");
  expect(navs.find((nav) => nav.id === "ops-tenant")?.label).toBe("ops.settings");
  expect(booting(configHub, ops)).not.toThrow();
});

// validateBoot never reads a section description, so only the generated schema shows the gate.
test("a section uses its declared settings description, else the audience sentence", () => {
  const sectionDescription = (extra: Record<string, string>) => {
    const texts = {
      "reporting.retention-days": "Retention (days)",
      "screen:reporting-tenant.title": "Reporting Settings",
      "reporting.settings": "Reporting",
      ...extra,
    };
    const reporting = feature("reporting", texts, (r) => {
      const write = access.roles("TenantAdmin");
      const mask = { title: "reporting.retention-days" };
      r.config({ keys: { retentionDays: createTenantConfig("number", { write, mask }) } });
    });
    const { screens } = buildConfigFeatureSchema(createRegistry([configHub, reporting]));
    const screen = screens.find((s): s is ConfigEditScreenDefinition => s.type === "configEdit");
    const section = screen?.layout.sections[0];
    if (section === undefined || !isFieldsEditSection(section)) {
      throw new Error("expected a generated configEdit screen with a fields section");
    }
    return section.description;
  };

  const declared = { "reporting.settings.description": "Configure how long reports are kept." };
  expect(sectionDescription(declared)).toBe("reporting.settings.description");
  expect(sectionDescription({})).toBe("config.settings.audience.tenant");
});

// An unmarked dot-form label may be literal text ("actions.open"), so only i18nKey() requires it.
describe("a dot-form nav label", () => {
  const bootingNav = (label: string, texts: Record<string, string> = {}) =>
    booting(feature("fw2313boot", texts, (r) => void r.nav({ id: "home", label })));
  const key = "fw2313.boot.optin.nav";

  test("marked with i18nKey() must be translated", () => {
    expect(bootingNav(i18nKey(key))).toThrow(`required translation key missing: "${key}"`);
    expect(bootingNav(i18nKey(key), { [key]: "Home" })).not.toThrow();
  });

  test("without the marker is literal text and never fails boot", () => {
    expect(bootingNav("fw2313.boot.never-marked.literal")).not.toThrow();
  });
});

describe("the extension-selector settings dashboard", () => {
  const { "config.settings.extensionSelectorHint": _hint, ...withoutHint } = SETTINGS_HUB_I18N;
  const hubWith = (keys: Parameters<FeatureRegistrar["translations"]>[0]["keys"]) =>
    defineFeature("config", (r) => {
      r.translations({ keys });
    });

  const secretsMount = defineFeature("secrets", (r) => {
    const schema = z.object({ key: z.string(), value: z.string() });
    r.writeHandler(stubWrite("set", { schema, access: { roles: ["TenantAdmin"] }, data: null }));
  });
  // Consumer-shaped: only the keys an app declared before the selector screen existed.
  const ownerTexts = {
    "mail-foundation.settings": "Mail",
    "screen:mail-foundation-tenant.title": "Mail",
    "mail.provider": "Provider",
  };
  const owner = feature("mail-foundation", ownerTexts, (r) => {
    r.extendsRegistrar("mailTransport", { onRegister: () => undefined });
    const keys = r.config({ keys: { provider: adminText("mail.provider", { default: "" }) } });
    r.extensionSelector("mailTransport", keys.provider);
  });
  const smtpTexts = {
    "mail-smtp.settings": "SMTP",
    "screen:mail-smtp-tenant.title": "SMTP",
    "smtp.host": "Host",
  };
  const smtp = feature("mail-smtp", smtpTexts, (r) => {
    r.requires({ features: ["mail-foundation"] });
    r.applyExtension({ name: "mailTransport", entity: "smtp" });
    r.config({ keys: { host: adminText("smtp.host", { default: "" }) } });
    r.secret({ name: "password", label: { en: "SMTP password" }, scope: "tenant" });
  });

  test("boots an app that declares only today's keys, but requires its own hint key", () => {
    expect(booting(hubWith(SETTINGS_HUB_I18N), secretsMount, owner, smtp)).not.toThrow();
    expect(booting(hubWith(withoutHint), secretsMount, owner, smtp)).toThrow(
      /Settings-Hub: required translation key missing: "config\.settings\.extensionSelectorHint"/,
    );
  });
});

type Translations = Parameters<FeatureRegistrar["translations"]>[0]["keys"];
const translated = (name: string, keys: Translations) =>
  defineFeature(name, (r) => {
    r.translations({ keys });
  });
const gap = (featureName: string, key: string, ...missingLocales: string[]) => ({
  featureName,
  key,
  missingLocales,
});

describe("translation locale consistency per feature", () => {
  test("lists every gap in one error with sorted locales", () => {
    const mixed = translated("mixed", {
      a: { en: "A", de: "A", fr: "A" },
      b: { en: "B" },
      c: { de: "C", fr: "C" },
    });
    expect(findTranslationLocaleGaps([mixed])).toEqual([
      gap("mixed", "b", "de", "fr"),
      gap("mixed", "c", "en"),
    ]);
    expect(booting(mixed)).toThrow(/key "b"[\s\S]*key "c"/);
  });

  test("the boot error names feature, key and missing locale", () => {
    const mixed = translated("mixed", { a: { en: "A", de: "A" }, b: { en: "B" } });
    expect(booting(mixed)).toThrow(
      /\[i18n\] Feature "mixed": translation key "b" is missing locale\(s\) de\./,
    );
  });

  test("complete, single-locale and plural entries do not fail", () => {
    const complete = translated("complete", {
      a: { en: "A", de: "A" },
      b: { en: { one: "one", other: "many" }, de: { one: "eins", other: "viele" } },
    });
    const englishOnly = translated("english-only", { a: { en: "A" }, b: { en: "B" } });
    expect(findTranslationLocaleGaps([complete, englishOnly])).toEqual([]);
    expect(booting(complete, englishOnly)).not.toThrow();
  });

  test.each([
    ["an empty string", ""],
    ["a whitespace-only string", " "],
    ["a plural with a blank form", { one: " ", other: "viele" }],
  ])("%s counts as missing", (_name, de) => {
    const blank = translated("blank", { a: { en: "A", de: "A" }, b: { en: "B", de } });
    expect(findTranslationLocaleGaps([blank])).toEqual([gap("blank", "b", "de")]);
  });
});

describe("requiredLocales", () => {
  const plural = { items: { en: { one: "1 item", other: "{count} items" } } };
  const localeEs = (one: string) =>
    translated("locale-es", {
      "shop:items.one": { es: one },
      "shop:items.other": { es: "{count} artículos" },
    });
  const shop = translated("shop", { title: { en: "T" }, "other:x": { en: "X" } });
  const blankDe = (de: string) => [translated("blank", { a: { en: "A", de } })];
  const localeDe = translated("locale-de", { "shop:title": { de: "T" } });

  test.each<[string, FeatureDefinition[], string[], ReturnType<typeof gap>[]]>([
    [
      "a key without a required locale is a gap of the defining feature",
      [translated("shop", { title: { en: "T", de: "T" } })],
      ["en", "de", "es"],
      [gap("shop", "title", "es")],
    ],
    [
      "a locale package translating the full feature:key closes the gap",
      [shop, localeDe],
      ["en", "de"],
      [gap("shop", "other:x", "de")],
    ],
    ["a locale nobody requires is no gap", [shop, localeDe], ["en"], []],
    [
      "a locale package's flat plural keys cover the feature's plural key",
      [translated("shop", plural), localeEs("1 artículo")],
      ["en", "es"],
      [],
    ],
    [
      "a blank flat plural form of a locale package leaves that locale missing",
      [translated("shop", plural), localeEs(" ")],
      ["en", "es"],
      [gap("shop", "items", "es")],
    ],
    [
      "two regular features sharing a plain key do not cover each other",
      [
        translated("shop", { title: { en: "T" } }),
        translated("blog", { title: { en: "T", de: "T" } }),
      ],
      ["en", "de"],
      [gap("shop", "title", "de")],
    ],
    ["an empty string counts as missing", blankDe(""), ["en", "de"], [gap("blank", "a", "de")]],
    ["a whitespace-only string too", blankDe("\n "), ["en", "de"], [gap("blank", "a", "de")]],
  ])("%s", (_name, features, locales, gaps) => {
    expect(findRequiredLocaleGaps(features, locales)).toEqual(gaps);
  });

  test("validateBoot throws with requiredLocales and passes without", () => {
    const titled = [translated("shop", { title: { en: "T" } })];
    expect(() => validateBoot(titled, { requiredLocales: ["en", "de"] })).toThrow(
      /key "title" is missing required locale\(s\) de[\s\S]*locale package/,
    );
    expect(() => validateBoot(titled)).not.toThrow();
    expect(() => validateBoot(titled, { requiredLocales: ["en"] })).not.toThrow();
  });
});

test("a sortOptions label must be translated", () => {
  const label = "shopsort:sort:number";
  const bootingOrders = (extra: Record<string, string>) => {
    const texts = { "shopsort:col:number": "Number", "screen:orders.title": "Orders", ...extra };
    const shopsort = feature("shopsort", texts, (r) => {
      const schema = z.object({
        sort: z.string().optional(),
        sortDirection: z.string().optional(),
      });
      r.queryHandler(stubQuery("order:list", { schema }));
      const columns = [{ field: "number", label: "shopsort:col:number" }];
      const byNumber = { field: "number", dir: "asc" } as const;
      r.screen(
        projectionList("orders", "shopsort:query:order:list", columns, {
          defaultSort: byNumber,
          sortOptions: [{ ...byNumber, label }],
        }),
      );
    });
    return booting(shopsort);
  };

  expect(bootingOrders({})).toThrow(`required translation key missing: "${label}"`);
  const remaining = violationsOf(bootingOrders({ [label]: "Number" }));
  expect(remaining.map(({ message }) => message).join()).not.toContain(label);
});

describe("notification category texts", () => {
  const bootingQuota = (texts: Record<string, string>) =>
    booting(
      feature("shop", texts, (r) => {
        const channels = { inApp: "on" } as const;
        const catalog = { kind: "notice", category: "quota", channels } as const;
        r.notification({ name: "quota", catalog: { ...catalog, timeToLiveMinutes: 60 } });
      }),
    );

  test("a catalog category without label and hint fails boot", () => {
    const boot = bootingQuota({});
    expect(ruleIdsOf(boot)).toContain("i18n/missing-category-key");
    expect(boot).toThrow("delivery.category.quota.label");
    expect(boot).toThrow("delivery.category.quota.hint");
  });

  test("both texts let boot pass", () => {
    const boot = bootingQuota({
      "delivery.category.quota.label": "Quota",
      "delivery.category.quota.hint": "Warnings before a limit is reached.",
    });
    expect(boot).not.toThrow();
  });
});

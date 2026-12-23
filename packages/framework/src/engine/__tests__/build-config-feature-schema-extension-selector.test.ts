import { describe, expect, test } from "bun:test";
import type { ConfigMask } from "@cosmicdrift/kumiko-types/config";
import type {
  ConfigEditScreenDefinition,
  ScreenDefinition,
} from "@cosmicdrift/kumiko-types/screen";
import * as z from "zod";
import { requiredKeysFromScreen } from "../../i18n/required-surface-keys.ts";
import { SETTINGS_HUB_I18N } from "../../i18n/settings-hub-keys.ts";
import { validateBoot } from "../boot-validator.ts";
import { buildConfigFeatureSchema, SETTINGS_HUB_FEATURE } from "../build-config-feature-schema.ts";
import { access, createSystemConfig, createTenantConfig } from "../config-helpers.ts";
import { defineFeature } from "../define-feature.ts";
import { selectablePluginIds } from "../extension-selector-plugins.ts";
import { createRegistry } from "../registry.ts";
import type { FeatureDefinition } from "../types/index.ts";
import { screenOf, stubWrite } from "./boot-fixtures.ts";

type Registrar = Parameters<Parameters<typeof defineFeature>[1]>[0];
type Schema = ReturnType<typeof buildConfigFeatureSchema>;

const tenantText = (title: string, mask: Partial<ConfigMask> = {}) =>
  createTenantConfig("text", {
    default: "",
    write: access.roles("TenantAdmin", "Admin"),
    mask: { title, ...mask },
  });
const systemText = (title: string) =>
  createSystemConfig("text", { default: "", write: access.systemAdmin, mask: { title } });
const smtpPassword = { name: "password", label: { en: "SMTP password" }, scope: "tenant" as const };

const secretsFeature = () =>
  defineFeature("secrets", (r) => {
    r.writeHandler(
      stubWrite("set", {
        schema: z.object({ key: z.string(), value: z.string() }),
        access: { roles: ["TenantAdmin", "Admin", "SystemAdmin"] },
        data: null,
      }),
    );
  });

function selectorOwner(
  name: string,
  extension: string,
  provider: ReturnType<typeof tenantText>,
  extra?: (r: Registrar) => void,
) {
  return defineFeature(name, (r) => {
    r.extendsRegistrar(extension, { onRegister: () => undefined });
    const keys = r.config({ keys: { provider } });
    r.extensionSelector(extension, keys.provider);
    extra?.(r);
  });
}

const mailFoundation = (extra?: (r: Registrar) => void) =>
  selectorOwner(
    "mail-foundation",
    "mailTransport",
    tenantText("mail.provider", { order: 1, icon: "mail" }),
    (r) => {
      r.translations({
        keys: {
          "mail-foundation.settings": { en: "Mail", de: "Mail-Versand" },
          "mail-foundation.settings.tenant": { en: "Mail (tenant)", de: "Mail (Mandant)" },
        },
      });
      extra?.(r);
    },
  );

const mailPlugin = (name: string, entity: string, setup?: (r: Registrar) => void) =>
  defineFeature(name, (r) => {
    r.requires({ features: ["mail-foundation"] });
    r.applyExtension({ name: "mailTransport", entity });
    setup?.(r);
  });

const smtp = mailPlugin("mail-smtp", "smtp", (r) => {
  r.config({ keys: { host: tenantText("smtp.host"), relay: systemText("smtp.relay") } });
  r.secret({ ...smtpPassword, required: true });
});
const inmemory = mailPlugin("mail-inmemory", "inmemory", (r) => {
  const capture = createTenantConfig("boolean", {
    write: access.roles("TenantAdmin", "Admin"),
    mask: { title: "inmemory.capture" },
  });
  r.config({ keys: { capture } });
});
const stripe = defineFeature("stripe", (r) => {
  r.secret({ name: "apiKey", label: { en: "Stripe key" }, scope: "tenant" });
});
const gatedFeatures = () => [secretsFeature(), mailFoundation(), smtp, inmemory, stripe];

const build = (features: FeatureDefinition[]) => buildConfigFeatureSchema(createRegistry(features));

const mailForm = (schema: Schema) =>
  screenOf(schema.screens, "mail-foundation-tenant", "configEdit");
const screenIds = (schema: Schema) => schema.screens.map((s) => s.id);
const navIds = (schema: Schema) => schema.navs.map((n) => n.id);
const navById = (schema: Schema, id: string) => schema.navs.find((n) => n.id === id);
const globalSecretKeys = (schema: Schema) =>
  Object.keys(screenOf(schema.screens, "secrets", "secretsEdit").secretKeys);
const hasDashboard = (schema: Schema) => schema.screens.some((s) => s.type === "dashboard");
const pickedSmtp = { field: "mail-foundation-provider", eq: "smtp" };
const pickedInmemory = { field: "mail-foundation-provider", eq: "inmemory" };

describe("buildConfigFeatureSchema — extension selector", () => {
  test("selector key renders as select of plugin ids, at every scope it shows up", () => {
    expect(mailForm(build(gatedFeatures())).fields["mail-foundation-provider"]).toMatchObject({
      type: "select",
      options: ["", "inmemory", "smtp"],
      display: "radio",
    });
  });

  test("selector without any plugin stays a text field", () => {
    expect(mailForm(build([mailFoundation()])).fields["provider"]?.type).toBe("text");
  });

  test("without extra panels the owner tenant screen is the provider form itself", () => {
    const schema = build(gatedFeatures());
    expect(screenIds(schema)).toContain("mail-foundation-tenant");
    expect(screenIds(schema)).not.toContain("mail-foundation-tenant-selection");
    expect(hasDashboard(schema)).toBe(false);
    expect(mailForm(schema).dormant).toBeUndefined();
    expect(mailForm(schema).layout.variant).toBe("settings-list");
  });

  test("the provider form holds all provider settings and secrets, shown only while picked", () => {
    const form = mailForm(build(gatedFeatures()));
    expect(form.submitLabel).toBeUndefined();
    expect(form.configKeys).toEqual({
      "mail-foundation-provider": "mail-foundation:config:provider",
      "mail-inmemory-capture": "mail-inmemory:config:capture",
      "mail-smtp-host": "mail-smtp:config:host",
    });
    expect(form.secretKeys).toEqual({ "mail-smtp-password": "mail-smtp:secret:password" });
    expect(form.fields["mail-smtp-password"]).toMatchObject({ type: "text", writeOnly: true });
    expect(form.fieldLabels?.["mail-smtp-password"]).toBe("config.secret.mail-smtp.password.label");
    expect(form.requiredFields).toEqual(["mail-smtp-password"]);
    expect(form.layout.sections).toEqual([
      {
        title: "mail-foundation.settings",
        description: "config.settings.extensionSelectorHint",
        fields: ["mail-foundation-provider"],
      },
      {
        title: "mail-inmemory.settings",
        fields: [{ field: "mail-inmemory-capture", visible: pickedInmemory }],
      },
      {
        title: "mail-smtp.settings",
        fields: [
          { field: "mail-smtp-host", visible: pickedSmtp },
          { field: "mail-smtp-password", visible: pickedSmtp },
        ],
      },
    ]);
  });

  test("a plugin that names its secrets section gets it as an own section", () => {
    const titledSmtp = mailPlugin("mail-smtp", "smtp", (r) => {
      r.translations({ keys: { "mail-smtp.settings.secrets": { en: "SMTP sign-in" } } });
      r.secret(smtpPassword);
    });
    const schema = build([secretsFeature(), mailFoundation(), titledSmtp]);
    expect(mailForm(schema).layout.sections[1]).toEqual({
      title: "mail-smtp.settings.secrets",
      description: "config.secrets.description",
      fields: [{ field: "mail-smtp-password", visible: pickedSmtp }],
    });
  });

  test("a secret with its own write roles stays on the secrets screen", () => {
    const gatedSecret = mailPlugin("mail-smtp", "smtp", (r) => {
      r.config({ keys: { host: tenantText("smtp.host") } });
      r.secret({ ...smtpPassword, writeRoles: ["SystemAdmin"] });
    });
    const schema = build([secretsFeature(), mailFoundation(), gatedSecret]);
    expect(Object.keys(mailForm(schema).configKeys)).toEqual([
      "mail-foundation-provider",
      "mail-smtp-host",
    ]);
    expect(mailForm(schema).secretKeys).toBeUndefined();
    expect(globalSecretKeys(schema)).toEqual(["mail-smtp-password"]);
  });

  test("a plugin not selectable in settings is no option, but the server still accepts it", () => {
    const testInbox = defineFeature("mail-test-inbox", (r) => {
      r.requires({ features: ["mail-foundation"] });
      const extension = { name: "mailTransport", entity: "test-inbox" };
      r.applyExtension({ ...extension, selectableInSettings: false });
    });
    const registry = createRegistry([secretsFeature(), mailFoundation(), smtp, testInbox]);
    const form = mailForm(buildConfigFeatureSchema(registry));
    expect(form.fields["mail-foundation-provider"]).toMatchObject({
      type: "select",
      options: ["", "smtp"],
    });
    expect(selectablePluginIds(registry, "mailTransport")).toEqual(["smtp", "test-inbox"]);
  });

  test("plugin features lose their tenant screens and nav", () => {
    const schema = build(gatedFeatures());
    for (const id of ["mail-smtp-tenant", "mail-inmemory-tenant", "mail-smtp-tenant-secrets"]) {
      expect(screenIds(schema)).not.toContain(id);
    }
    expect(navIds(schema)).toContain("mail-foundation-tenant");
    expect(navIds(schema)).not.toContain("mail-smtp-tenant");
    expect(navIds(schema)).not.toContain("mail-inmemory-tenant");
  });

  test("owner nav keeps id/label/screen, form access is the union incl. secrets", () => {
    const schema = build(gatedFeatures());
    const nav = navById(schema, "mail-foundation-tenant");
    expect(nav).toMatchObject({
      screen: "mail-foundation-tenant",
      label: "mail-foundation.settings.tenant",
      parent: "audience-tenant",
      icon: "mail",
    });
    expect(mailForm(schema).access).toEqual({ roles: ["TenantAdmin", "Admin", "SystemAdmin"] });
    expect(nav?.access).toEqual(mailForm(schema).access);
  });

  test("global secrets screen drops gated secrets", () => {
    const schema = build(gatedFeatures());
    expect(globalSecretKeys(schema)).toEqual(["stripe-api-key"]);
    expect(schema.translations).toMatchObject({
      "config.secret.mail-smtp.password.label": { en: "SMTP password" },
      "config.secret.stripe.api-key.label": { en: "Stripe key" },
    });
  });

  test("only gated secrets: no global secrets screen/nav, audience nav keeps their access", () => {
    const schema = build([secretsFeature(), mailFoundation(), smtp, inmemory]);
    expect(screenIds(schema)).not.toContain("secrets");
    expect(navIds(schema)).not.toContain("secrets");
    expect(navById(schema, "audience-tenant")?.access).toEqual({
      roles: ["TenantAdmin", "Admin", "SystemAdmin"],
    });
  });

  test("the empty provider option is labelled by the selector's own text, else the generic", () => {
    const optionKey = "config:entity:__config-edit__:field:mail-foundation-provider:option:";
    const generic = { en: "Platform default" };
    const hub = defineFeature("config", (r) => {
      r.translations({ keys: { "config.settings.provider.platformDefault": generic } });
    });
    expect(build([hub, ...gatedFeatures()]).translations?.[optionKey]).toEqual(generic);

    const own = { en: "Platform mail" };
    const ownerLabelled = mailFoundation((r) =>
      r.translations({ keys: { "mail.provider.platformDefault": own } }),
    );
    const schema = build([hub, secretsFeature(), ownerLabelled, smtp, inmemory, stripe]);
    expect(schema.translations?.[optionKey]).toEqual(own);
  });

  test("two selector owners with a `provider` key each keep their own empty-option label", () => {
    const mailLabel = { en: "Platform mail" };
    const fileLabel = { en: "Platform storage" };
    const fileFoundation = selectorOwner(
      "file-foundation",
      "storageProbe",
      tenantText("file.provider", { order: 1 }),
      (r) =>
        r.translations({
          keys: {
            "file-foundation.settings": { en: "Files" },
            "file.provider.platformDefault": fileLabel,
          },
        }),
    );
    const s3 = defineFeature("file-s3", (r) => {
      r.requires({ features: ["file-foundation"] });
      r.applyExtension({ name: "storageProbe", entity: "s3" });
      r.config({ keys: { bucket: tenantText("s3.bucket") } });
    });
    const mail = mailFoundation((r) =>
      r.translations({ keys: { "mail.provider.platformDefault": mailLabel } }),
    );
    const schema = build([secretsFeature(), mail, smtp, inmemory, fileFoundation, s3]);
    const optionKey = (field: string) => `config:entity:__config-edit__:field:${field}:option:`;
    expect(schema.translations?.[optionKey("mail-foundation-provider")]).toEqual(mailLabel);
    expect(schema.translations?.[optionKey("file-foundation-provider")]).toEqual(fileLabel);
    expect(
      screenOf(schema.screens, "file-foundation-tenant", "configEdit").fields[
        "file-foundation-provider"
      ],
    ).toMatchObject({ type: "select", options: ["", "s3"] });
  });

  test("plugin system-scope screen and nav stay ungated", () => {
    const schema = build(gatedFeatures());
    expect(screenOf(schema.screens, "mail-smtp-system", "configEdit").dormant).toBeUndefined();
    expect(navById(schema, "mail-smtp-system")).toMatchObject({
      parent: "audience-system",
      screen: "mail-smtp-system",
    });
  });

  test("plugin feature registered under two ids keeps today's behaviour", () => {
    const twice = defineFeature("mail-smtp", (r) => {
      r.applyExtension({ name: "mailTransport", entity: "smtp" });
      r.applyExtension({ name: "mailTransport", entity: "smtps" });
      r.config({ keys: { host: tenantText("smtp.host") } });
      r.secret(smtpPassword);
    });
    const schema = build([secretsFeature(), mailFoundation(), twice, inmemory]);
    expect(navIds(schema)).toContain("mail-smtp-tenant");
    expect(screenOf(schema.screens, "mail-smtp-tenant", "configEdit").dormant).toBeUndefined();
    expect(globalSecretKeys(schema)).toEqual(["mail-smtp-password"]);
    expect(Object.keys(mailForm(schema).configKeys)).toEqual([
      "mail-foundation-provider",
      "mail-inmemory-capture",
    ]);
  });

  test("plugin feature shared by two selectors keeps today's behaviour", () => {
    const sms = selectorOwner("sms-foundation", "smsTransport", tenantText("sms.provider"));
    const both = defineFeature("mail-smtp", (r) => {
      r.applyExtension({ name: "mailTransport", entity: "smtp" });
      r.applyExtension({ name: "smsTransport", entity: "gateway" });
      r.config({ keys: { host: tenantText("smtp.host") } });
    });
    const schema = build([mailFoundation(), sms, both]);
    expect(navIds(schema)).toContain("mail-smtp-tenant");
    expect(schema.screens.find((s) => s.id === "mail-foundation-tenant")?.type).toBe("configEdit");
  });

  test("selector key not visible at tenant scope: no dashboard, plugins untouched", () => {
    const provider = systemText("mail.provider");
    const systemOnly = selectorOwner("mail-foundation", "mailTransport", provider);
    const schema = build([systemOnly, smtp, inmemory]);
    expect(hasDashboard(schema)).toBe(false);
    expect(navIds(schema)).toContain("mail-smtp-tenant");
    expect(
      screenOf(schema.screens, "mail-foundation-system", "configEdit").fields[
        "mail-foundation-provider"
      ]?.type,
    ).toBe("select");
  });

  test("app without a masked selector is unchanged", () => {
    const unmasked = createTenantConfig("text", { default: "" });
    const unmaskedOwner = selectorOwner("mail-foundation", "mailTransport", unmasked);
    const schema = build([secretsFeature(), unmaskedOwner, smtp, inmemory, stripe]);
    expect(hasDashboard(schema)).toBe(false);
    expect(navIds(schema)).toContain("mail-smtp-tenant");
    expect(globalSecretKeys(schema).sort()).toEqual(["mail-smtp-password", "stripe-api-key"]);
    expect(screenOf(schema.screens, "mail-smtp-tenant", "configEdit").dormant).toBeUndefined();
  });
});

describe("generated selector dashboard — boot validation", () => {
  type Rewrite = (screen: ConfigEditScreenDefinition) => ScreenDefinition;

  // Re-registers the GENERATED hub screens on the config stand-in so validateBoot runs
  // its real dashboard/configEdit checks (config keys and secret keys) on them.
  function hubHostFeature(rewriteSecretForm: Rewrite = (s) => s): FeatureDefinition {
    const schema = build(gatedFeatures());
    // i18n coverage of the hub is asserted in the i18n-keys boot test; here every
    // required key is defined so only the screen/panel checks can fail.
    const translationKeys = Object.fromEntries(
      schema.screens
        .flatMap((s) =>
          requiredKeysFromScreen(SETTINGS_HUB_FEATURE, s, { treatDotFormAsKey: true }),
        )
        .map((key) => [key, { en: key }]),
    );
    return defineFeature("config", (r) => {
      r.translations({ keys: { ...translationKeys, ...SETTINGS_HUB_I18N } });
      for (const screen of schema.screens) {
        const isSecretForm = screen.type === "configEdit" && screen.secretKeys !== undefined;
        r.screen(isSecretForm ? rewriteSecretForm(screen) : screen);
      }
    });
  }

  test("the provider form and its dashboard pass the boot checks", () => {
    expect(() => validateBoot([hubHostFeature(), ...gatedFeatures()])).not.toThrow();
  });

  const rejected: [string, Rewrite, RegExp][] = [
    [
      "a form field mapped to an undeclared secret",
      (s) => ({ ...s, secretKeys: { "mail-smtp-password": "mail-smtp:secret:nope" } }),
      /secret "mail-smtp:secret:nope" is not declared/,
    ],
    [
      "a secret mapped onto a readable field",
      (s) => ({ ...s, fields: { ...s.fields, "mail-smtp-password": { type: "text" } } }),
      /no writeOnly text field/,
    ],
  ];
  test.each(rejected)("%s is rejected", (_case, rewrite, message) => {
    expect(() => validateBoot([hubHostFeature(rewrite), ...gatedFeatures()])).toThrow(message);
  });
});

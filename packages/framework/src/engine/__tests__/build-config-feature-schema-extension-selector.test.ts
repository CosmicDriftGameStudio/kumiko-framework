import { describe, expect, test } from "bun:test";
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
import { stubWrite } from "./boot-fixtures.ts";

const TENANT_ADMIN_WRITE = access.roles("TenantAdmin", "Admin");

function secretsFeature() {
  return defineFeature("secrets", (r) => {
    r.writeHandler(
      stubWrite("set", {
        schema: z.object({ key: z.string(), value: z.string() }),
        access: { roles: ["TenantAdmin", "Admin", "SystemAdmin"] },
        data: null,
      }),
    );
  });
}

function mailFoundation(extra?: (r: Parameters<Parameters<typeof defineFeature>[1]>[0]) => void) {
  return defineFeature("mail-foundation", (r) => {
    r.translations({
      keys: {
        "mail-foundation.settings": { en: "Mail", de: "Mail-Versand" },
        "mail-foundation.settings.tenant": { en: "Mail (tenant)", de: "Mail (Mandant)" },
      },
    });
    r.extendsRegistrar("mailTransport", { onRegister: () => undefined });
    const keys = r.config({
      keys: {
        provider: createTenantConfig("text", {
          default: "",
          write: TENANT_ADMIN_WRITE,
          mask: { title: "mail.provider", order: 1, icon: "mail" },
        }),
      },
    });
    r.extensionSelector("mailTransport", keys.provider);
    extra?.(r);
  });
}

const smtp = defineFeature("mail-smtp", (r) => {
  r.requires({ features: ["mail-foundation"] });
  r.applyExtension({ name: "mailTransport", entity: "smtp" });
  r.config({
    keys: {
      host: createTenantConfig("text", {
        default: "",
        write: TENANT_ADMIN_WRITE,
        mask: { title: "smtp.host" },
      }),
      relay: createSystemConfig("text", {
        default: "",
        write: access.systemAdmin,
        mask: { title: "smtp.relay" },
      }),
    },
  });
  r.secret({ name: "password", label: { en: "SMTP password" }, scope: "tenant", required: true });
});

const inmemory = defineFeature("mail-inmemory", (r) => {
  r.requires({ features: ["mail-foundation"] });
  r.applyExtension({ name: "mailTransport", entity: "inmemory" });
  r.config({
    keys: {
      capture: createTenantConfig("boolean", {
        write: TENANT_ADMIN_WRITE,
        mask: { title: "inmemory.capture" },
      }),
    },
  });
});

const stripe = defineFeature("stripe", (r) => {
  r.secret({ name: "apiKey", label: { en: "Stripe key" }, scope: "tenant" });
});

function build(features: FeatureDefinition[]) {
  return buildConfigFeatureSchema(createRegistry(features));
}

function screenOf<T extends ScreenDefinition["type"]>(
  schema: ReturnType<typeof buildConfigFeatureSchema>,
  id: string,
  type: T,
): Extract<ScreenDefinition, { type: T }> {
  const s = schema.screens.find((x) => x.id === id);
  if (s === undefined || s.type !== type) throw new Error(`no ${type} screen "${id}"`);
  return s as Extract<ScreenDefinition, { type: T }>; // @cast-boundary type checked on the line above
}

const gatedFeatures = () => [secretsFeature(), mailFoundation(), smtp, inmemory, stripe];

describe("buildConfigFeatureSchema — extension selector", () => {
  test("selector key renders as select of plugin ids, at every scope it shows up", () => {
    const schema = build(gatedFeatures());
    const selection = screenOf(schema, "mail-foundation-tenant", "configEdit");
    expect(selection.fields["mail-foundation-provider"]).toMatchObject({
      type: "select",
      options: ["", "inmemory", "smtp"],
      display: "radio",
    });
  });

  test("selector without any plugin stays a text field", () => {
    const schema = build([mailFoundation()]);
    const screen = screenOf(schema, "mail-foundation-tenant", "configEdit");
    expect(screen.fields["provider"]?.type).toBe("text");
  });

  test("without extra panels the owner tenant screen is the provider form itself", () => {
    const schema = build(gatedFeatures());
    const ids = schema.screens.map((s) => s.id);
    expect(ids).toContain("mail-foundation-tenant");
    expect(ids).not.toContain("mail-foundation-tenant-selection");
    expect(schema.screens.some((s) => s.type === "dashboard")).toBe(false);
    const form = screenOf(schema, "mail-foundation-tenant", "configEdit");
    expect(form.dormant).toBeUndefined();
    expect(form.layout.variant).toBe("settings-list");
  });

  test("the provider form holds every provider's settings and secrets, each shown only while it is picked", () => {
    const schema = build(gatedFeatures());
    const form = screenOf(schema, "mail-foundation-tenant", "configEdit");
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
        fields: [
          {
            field: "mail-inmemory-capture",
            visible: { field: "mail-foundation-provider", eq: "inmemory" },
          },
        ],
      },
      {
        title: "mail-smtp.settings",
        fields: [
          { field: "mail-smtp-host", visible: { field: "mail-foundation-provider", eq: "smtp" } },
          {
            field: "mail-smtp-password",
            visible: { field: "mail-foundation-provider", eq: "smtp" },
          },
        ],
      },
    ]);
  });

  test("a plugin that names its secrets section gets it as an own section", () => {
    const titledSmtp = defineFeature("mail-smtp", (r) => {
      r.requires({ features: ["mail-foundation"] });
      r.applyExtension({ name: "mailTransport", entity: "smtp" });
      r.translations({ keys: { "mail-smtp.settings.secrets": { en: "SMTP sign-in" } } });
      r.secret({ name: "password", label: { en: "SMTP password" }, scope: "tenant" });
    });
    const schema = build([secretsFeature(), mailFoundation(), titledSmtp]);
    const form = screenOf(schema, "mail-foundation-tenant", "configEdit");
    expect(form.layout.sections[1]).toEqual({
      title: "mail-smtp.settings.secrets",
      description: "config.secrets.description",
      fields: [
        { field: "mail-smtp-password", visible: { field: "mail-foundation-provider", eq: "smtp" } },
      ],
    });
  });

  test("a secret with its own write roles stays on the secrets screen", () => {
    const gatedSecret = defineFeature("mail-smtp", (r) => {
      r.requires({ features: ["mail-foundation"] });
      r.applyExtension({ name: "mailTransport", entity: "smtp" });
      r.config({
        keys: {
          host: createTenantConfig("text", {
            default: "",
            write: TENANT_ADMIN_WRITE,
            mask: { title: "smtp.host" },
          }),
        },
      });
      r.secret({
        name: "password",
        label: { en: "SMTP password" },
        scope: "tenant",
        writeRoles: ["SystemAdmin"],
      });
    });
    const schema = build([secretsFeature(), mailFoundation(), gatedSecret]);
    const form = screenOf(schema, "mail-foundation-tenant", "configEdit");
    expect(Object.keys(form.configKeys)).toEqual(["mail-foundation-provider", "mail-smtp-host"]);
    expect(form.secretKeys).toBeUndefined();
    expect(Object.keys(screenOf(schema, "secrets", "secretsEdit").secretKeys)).toEqual([
      "mail-smtp-password",
    ]);
  });

  test("a plugin registered as not selectable in settings is no option, but the server still accepts it", () => {
    const testInbox = defineFeature("mail-test-inbox", (r) => {
      r.requires({ features: ["mail-foundation"] });
      r.applyExtension({
        name: "mailTransport",
        entity: "test-inbox",
        selectableInSettings: false,
      });
    });
    const registry = createRegistry([secretsFeature(), mailFoundation(), smtp, testInbox]);
    const form = screenOf(
      buildConfigFeatureSchema(registry),
      "mail-foundation-tenant",
      "configEdit",
    );
    expect(form.fields["mail-foundation-provider"]).toMatchObject({
      type: "select",
      options: ["", "smtp"],
    });
    expect(selectablePluginIds(registry, "mailTransport")).toEqual(["smtp", "test-inbox"]);
  });

  test("plugin features lose their tenant screens and nav", () => {
    const schema = build(gatedFeatures());
    const screenIds = schema.screens.map((s) => s.id);
    for (const id of ["mail-smtp-tenant", "mail-inmemory-tenant", "mail-smtp-tenant-secrets"]) {
      expect(screenIds).not.toContain(id);
    }

    const navIds = schema.navs.map((n) => n.id);
    expect(navIds).toContain("mail-foundation-tenant");
    expect(navIds).not.toContain("mail-smtp-tenant");
    expect(navIds).not.toContain("mail-inmemory-tenant");
  });

  test("owner nav keeps id/label/screen and the form access is the union incl. secrets", () => {
    const schema = build(gatedFeatures());
    const nav = schema.navs.find((n) => n.id === "mail-foundation-tenant");
    expect(nav).toMatchObject({
      screen: "mail-foundation-tenant",
      label: "mail-foundation.settings.tenant",
      parent: "audience-tenant",
      icon: "mail",
    });
    const form = screenOf(schema, "mail-foundation-tenant", "configEdit");
    expect(form.access).toEqual({ roles: ["TenantAdmin", "Admin", "SystemAdmin"] });
    expect(nav?.access).toEqual(form.access);
  });

  test("global secrets screen drops gated secrets", () => {
    const schema = build(gatedFeatures());
    const globalScreen = screenOf(schema, "secrets", "secretsEdit");
    expect(Object.keys(globalScreen.secretKeys)).toEqual(["stripe-api-key"]);
    expect(schema.translations).toMatchObject({
      "config.secret.mail-smtp.password.label": { en: "SMTP password" },
      "config.secret.stripe.api-key.label": { en: "Stripe key" },
    });
  });

  test("global secrets screen and nav vanish when only gated secrets exist; audience nav keeps secrets access", () => {
    const schema = build([secretsFeature(), mailFoundation(), smtp, inmemory]);
    expect(schema.screens.some((s) => s.id === "secrets")).toBe(false);
    expect(schema.navs.some((n) => n.id === "secrets")).toBe(false);
    const audience = schema.navs.find((n) => n.id === "audience-tenant");
    expect(audience?.access).toEqual({ roles: ["TenantAdmin", "Admin", "SystemAdmin"] });
  });

  test("the empty provider option is labelled by the selector's own text, else the generic one", () => {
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
    const fileFoundation = defineFeature("file-foundation", (r) => {
      r.translations({
        keys: {
          "file-foundation.settings": { en: "Files" },
          "file.provider.platformDefault": fileLabel,
        },
      });
      r.extendsRegistrar("storageProbe", { onRegister: () => undefined });
      const keys = r.config({
        keys: {
          provider: createTenantConfig("text", {
            default: "",
            write: TENANT_ADMIN_WRITE,
            mask: { title: "file.provider", order: 1 },
          }),
        },
      });
      r.extensionSelector("storageProbe", keys.provider);
    });
    const s3 = defineFeature("file-s3", (r) => {
      r.requires({ features: ["file-foundation"] });
      r.applyExtension({ name: "storageProbe", entity: "s3" });
      r.config({
        keys: {
          bucket: createTenantConfig("text", {
            default: "",
            write: TENANT_ADMIN_WRITE,
            mask: { title: "s3.bucket" },
          }),
        },
      });
    });
    const mail = mailFoundation((r) =>
      r.translations({ keys: { "mail.provider.platformDefault": mailLabel } }),
    );
    const schema = build([secretsFeature(), mail, smtp, inmemory, fileFoundation, s3]);
    const prefix = "config:entity:__config-edit__:field:";
    expect(schema.translations?.[`${prefix}mail-foundation-provider:option:`]).toEqual(mailLabel);
    expect(schema.translations?.[`${prefix}file-foundation-provider:option:`]).toEqual(fileLabel);
    expect(
      screenOf(schema, "file-foundation-tenant", "configEdit").fields["file-foundation-provider"],
    ).toMatchObject({ type: "select", options: ["", "s3"] });
  });

  test("plugin system-scope screen and nav stay ungated", () => {
    const schema = build(gatedFeatures());
    expect(screenOf(schema, "mail-smtp-system", "configEdit").dormant).toBeUndefined();
    expect(schema.navs.find((n) => n.id === "mail-smtp-system")).toMatchObject({
      parent: "audience-system",
      screen: "mail-smtp-system",
    });
  });

  test("plugin feature registered under two ids keeps today's behaviour", () => {
    const twice = defineFeature("mail-smtp", (r) => {
      r.applyExtension({ name: "mailTransport", entity: "smtp" });
      r.applyExtension({ name: "mailTransport", entity: "smtps" });
      r.config({
        keys: {
          host: createTenantConfig("text", {
            default: "",
            write: TENANT_ADMIN_WRITE,
            mask: { title: "smtp.host" },
          }),
        },
      });
      r.secret({ name: "password", label: { en: "SMTP password" }, scope: "tenant" });
    });
    const schema = build([secretsFeature(), mailFoundation(), twice, inmemory]);
    expect(schema.navs.map((n) => n.id)).toContain("mail-smtp-tenant");
    expect(screenOf(schema, "mail-smtp-tenant", "configEdit").dormant).toBeUndefined();
    expect(Object.keys(screenOf(schema, "secrets", "secretsEdit").secretKeys)).toEqual([
      "mail-smtp-password",
    ]);
    const form = screenOf(schema, "mail-foundation-tenant", "configEdit");
    expect(Object.keys(form.configKeys)).toEqual([
      "mail-foundation-provider",
      "mail-inmemory-capture",
    ]);
  });

  test("plugin feature shared by two selectors keeps today's behaviour", () => {
    const otherFoundation = defineFeature("sms-foundation", (r) => {
      r.extendsRegistrar("smsTransport", { onRegister: () => undefined });
      const keys = r.config({
        keys: {
          provider: createTenantConfig("text", {
            default: "",
            write: TENANT_ADMIN_WRITE,
            mask: { title: "sms.provider" },
          }),
        },
      });
      r.extensionSelector("smsTransport", keys.provider);
    });
    const both = defineFeature("mail-smtp", (r) => {
      r.applyExtension({ name: "mailTransport", entity: "smtp" });
      r.applyExtension({ name: "smsTransport", entity: "gateway" });
      r.config({
        keys: {
          host: createTenantConfig("text", {
            default: "",
            write: TENANT_ADMIN_WRITE,
            mask: { title: "smtp.host" },
          }),
        },
      });
    });
    const schema = build([mailFoundation(), otherFoundation, both]);
    expect(schema.navs.map((n) => n.id)).toContain("mail-smtp-tenant");
    expect(schema.screens.find((s) => s.id === "mail-foundation-tenant")?.type).toBe("configEdit");
  });

  test("selector key not visible at tenant scope: no dashboard, plugins untouched", () => {
    const systemOnlyOwner = defineFeature("mail-foundation", (r) => {
      r.extendsRegistrar("mailTransport", { onRegister: () => undefined });
      const keys = r.config({
        keys: {
          provider: createSystemConfig("text", {
            default: "",
            write: access.systemAdmin,
            mask: { title: "mail.provider" },
          }),
        },
      });
      r.extensionSelector("mailTransport", keys.provider);
    });
    const schema = build([systemOnlyOwner, smtp, inmemory]);
    expect(schema.screens.some((s) => s.type === "dashboard")).toBe(false);
    expect(schema.navs.map((n) => n.id)).toContain("mail-smtp-tenant");
    expect(
      screenOf(schema, "mail-foundation-system", "configEdit").fields["mail-foundation-provider"]
        ?.type,
    ).toBe("select");
  });

  test("app without a masked selector is unchanged", () => {
    const unmaskedOwner = defineFeature("mail-foundation", (r) => {
      r.extendsRegistrar("mailTransport", { onRegister: () => undefined });
      const keys = r.config({ keys: { provider: createTenantConfig("text", { default: "" }) } });
      r.extensionSelector("mailTransport", keys.provider);
    });
    const schema = build([secretsFeature(), unmaskedOwner, smtp, inmemory, stripe]);
    expect(schema.screens.some((s) => s.type === "dashboard")).toBe(false);
    expect(schema.navs.map((n) => n.id)).toContain("mail-smtp-tenant");
    expect(Object.keys(screenOf(schema, "secrets", "secretsEdit").secretKeys).sort()).toEqual([
      "mail-smtp-password",
      "stripe-api-key",
    ]);
    expect(screenOf(schema, "mail-smtp-tenant", "configEdit").dormant).toBeUndefined();
  });
});

describe("generated selector dashboard — boot validation", () => {
  // Re-registers the GENERATED hub screens on the config stand-in so validateBoot runs
  // its real dashboard/configEdit checks (config keys and secret keys) on them.
  function hubHostFeature(
    rewrite: (screen: ScreenDefinition) => ScreenDefinition = (s) => s,
  ): FeatureDefinition {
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
      for (const screen of schema.screens) r.screen(rewrite(screen));
    });
  }

  function withSecretKeys(
    secretKeys: Readonly<Record<string, string>>,
  ): (screen: ScreenDefinition) => ScreenDefinition {
    return (screen) =>
      screen.type === "configEdit" && screen.secretKeys !== undefined
        ? ({ ...screen, secretKeys } satisfies ConfigEditScreenDefinition)
        : screen;
  }

  test("the provider form and its dashboard pass the boot checks", () => {
    expect(() => validateBoot([hubHostFeature(), ...gatedFeatures()])).not.toThrow();
  });

  test("a form field mapped to an undeclared secret is rejected", () => {
    const host = hubHostFeature(withSecretKeys({ "mail-smtp-password": "mail-smtp:secret:nope" }));
    expect(() => validateBoot([host, ...gatedFeatures()])).toThrow(
      /secret "mail-smtp:secret:nope" is not declared/,
    );
  });

  test("a secret mapped onto a readable field is rejected", () => {
    const host = hubHostFeature((screen) =>
      screen.type === "configEdit" && screen.secretKeys !== undefined
        ? {
            ...screen,
            fields: { ...screen.fields, "mail-smtp-password": { type: "text" } },
          }
        : screen,
    );
    expect(() => validateBoot([host, ...gatedFeatures()])).toThrow(/no writeOnly text field/);
  });
});

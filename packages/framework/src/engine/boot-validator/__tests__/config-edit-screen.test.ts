import { describe, expect, test } from "bun:test";
import { booting } from "../../__tests__/boot-fixtures.ts";
import { createTenantConfig } from "../../config-helpers.ts";
import { type Loose, registerWrites, screenFrom } from "./_screen-fixtures.ts";

const SITE_NAME = "shop:config:site-name";
const CONFIG_KEYS = { siteName: SITE_NAME, maxUploadMb: "shop:config:max-upload-mb" };
const FIELDS = { siteName: { type: "text" }, maxUploadMb: { type: "number" } };

const settings = (screen: Loose) =>
  booting("shop", (r) => {
    r.config({
      keys: {
        "site-name": createTenantConfig("text", { default: "" }),
        "max-upload-mb": createTenantConfig("number", { default: 10 }),
        brandingTitle: createTenantConfig("text", { default: "" }),
      },
    });
    r.secret({ name: "smtp-password", label: { en: "SMTP password" }, scope: "tenant" });
    registerWrites(r, "probe");
    r.screen(
      screenFrom({
        id: "settings",
        type: "configEdit",
        scope: "tenant",
        configKeys: CONFIG_KEYS,
        fields: FIELDS,
        layout: { sections: [{ title: "Basics", fields: ["siteName", "maxUploadMb"] }] },
        ...screen,
      }),
    );
  });
const sections = (list: Loose[], rest: Loose = {}) =>
  settings({ layout: { sections: list, ...rest } });
const extension = (component: Loose) =>
  sections([{ kind: "extension", title: "Custom", component }]);
const secretIn = (scope: string) =>
  settings({
    scope,
    configKeys: {},
    secretKeys: { smtpPassword: "shop:secret:smtp-password" },
    fields: { smtpPassword: { type: "text", writeOnly: true } },
    layout: { sections: [{ title: "Mail", fields: ["smtpPassword"] }] },
  });
const probe = {
  id: "probe",
  handler: "shop:write:probe",
  label: "shop.probe.label",
  buttonLabel: "shop.probe.button",
  afterField: "siteName",
};
const step1 = { title: "Step 1", fields: ["siteName"] };
const step2 = { title: "Step 2", fields: ["maxUploadMb"] };

describe("configEdit screen", () => {
  test.each<[string, () => void]>([
    ["consistent fields, layout and configKeys", settings({})],
    // r.config registers "brandingTitle" under its kebab-case name.
    [
      "the kebab-case name of a camelCase config key",
      settings({ configKeys: { ...CONFIG_KEYS, siteName: "shop:config:branding-title" } }),
    ],
    ["an extension section with a react component", extension({ react: "Panel" })],
    ["secretKeys on a tenant screen", secretIn("tenant")],
    ["secretKeys on a system screen", secretIn("system")],
    ["an action after a field of the layout", settings({ actions: [probe] })],
  ])("accepts %s", (_name, boot) => {
    expect(boot).not.toThrow();
  });

  test.each<[RegExp, () => void]>([
    [/has empty fields map — declare at least one field/, settings({ fields: {} })],
    [
      /field "siteName" has no `type` set/,
      settings({ fields: { ...FIELDS, siteName: { required: true } } }),
    ],
    [/has an empty sections list/, sections([])],
    [/layout references unknown field "ghost"/, sections([{ title: "x", fields: ["ghost"] }])],
    // Without a mapping no value could be loaded at runtime.
    [
      /field "siteName" has no entry in the configKeys map/,
      settings({ configKeys: { maxUploadMb: CONFIG_KEYS.maxUploadMb } }),
    ],
    [
      /Config key "shop:config:typo-here" is not declared in any feature registry/,
      settings({ configKeys: { ...CONFIG_KEYS, siteName: "shop:config:typo-here" } }),
    ],
    // Without a react/native marker an extension section would render empty without an error.
    [/\(configEdit\) extension section "Custom" has no component/, extension({})],
    [
      /\(configEdit\) secretKeys names unknown field "smtpPassword"\./,
      settings({ secretKeys: { smtpPassword: SITE_NAME } }),
    ],
    [/maps secret "shop:secret:smtp-password" on a user-scope screen/, secretIn("user")],
    [
      /action "probe" → handler "shop:write:ghost" is not a registered write handler/,
      settings({ actions: [{ ...probe, handler: "shop:write:ghost" }] }),
    ],
    [
      /action "probe" afterField "ghost" is not a field of the layout/,
      settings({ actions: [{ ...probe, afterField: "ghost" }] }),
    ],
    [/action id "probe" is declared twice/, settings({ actions: [probe, probe] })],
    [
      /\(configEdit\).*mode: "wizard" but only 1 section\(s\)/,
      sections([step1], { mode: "wizard" }),
    ],
    [/"form-draft" is not mounted/, sections([step1, step2], { mode: "wizard", draft: true })],
  ])("rejects %p", (message, boot) => {
    expect(boot).toThrow(message);
  });
});

import { describe, expect, test } from "bun:test";
import type { FeatureRegistrar } from "@cosmicdrift/kumiko-types/feature-registrar";
import {
  access,
  createSystemConfig,
  createTenantConfig,
  createUserConfig,
} from "../config-helpers.ts";
import { defineFeature } from "../define-feature.ts";
import { type AccessRule, isOpenToAllGranted } from "../types/handlers.ts";
import { buildHub, idsOf } from "./_schema-fixtures.ts";
import { screenOf } from "./boot-fixtures.ts";

type Keys = Parameters<FeatureRegistrar["config"]>[0]["keys"];
type Hub = ReturnType<typeof buildHub>;

const feature = (name: string, keys: Keys, translations?: Record<string, { en: string }>) =>
  defineFeature(name, (r) => {
    if (translations) r.translations({ keys: translations });
    r.config({ keys });
  });
const text = (title: string) => createTenantConfig("text", { mask: { title } });

const hubScreen = (hub: Hub, id: string) => screenOf(hub.screens, id, "configEdit");
const navById = (hub: Hub, id: string) => hub.navs.find((nav) => nav.id === id);
/** The tenant screen of an app that consists of one feature. */
const tenantScreen = (name: string, ...rest: [Keys, Record<string, { en: string }>?]) =>
  hubScreen(buildHub(feature(name, ...rest)), `${name}-tenant`);

const rolesOf = (rule?: AccessRule) => (rule && "roles" in rule ? rule.roles : []);

const SYSTEM_ADMIN = { roles: ["SystemAdmin"] };
const ADMINS = { roles: ["TenantAdmin", "Admin", "SystemAdmin"] };
const OPEN_TO_ALL = {
  openToAll: {
    reason:
      'config key declares the "all" role, so every signed-in user of the tenant may read/write it',
  },
};

describe("buildConfigFeatureSchema — screens, navs and workspace of two features", () => {
  // The keys without a mask, with the machine-only default write ["system"] or computed
  // must never reach the human hub.
  const billing = feature("billing", {
    apiKey: createSystemConfig("text", {
      write: access.systemAdmin,
      mask: { title: "billing.api-key" },
    }),
    stripeKey: createTenantConfig("text", { mask: { title: "billing.stripe-key", order: 1 } }),
    currency: createTenantConfig("select", {
      options: ["eur", "usd"],
      mask: { title: "billing.currency", order: 2 },
    }),
    internalFlag: createTenantConfig("boolean", {}),
    platformFee: createSystemConfig("number", { mask: { title: "billing.platform-fee" } }),
    derived: createTenantConfig("number", {
      computed: async () => 5,
      mask: { title: "billing.derived" },
    }),
  });
  const notify = feature("notify", {
    fromAddress: text("notify.from"),
    digest: createUserConfig("boolean", { mask: { title: "notify.digest" } }),
  });
  const hub = buildHub(billing, notify);

  test("audience parents are grouping nodes ordered system<tenant<user, children open their screen", () => {
    const audience = (scope: string, icon: string, order: number, gate: object) => {
      const label = `config.settings.${scope}`;
      return { id: `audience-${scope}`, label, icon, order, access: gate };
    };
    const child = (name: string, scope: string) =>
      expect.objectContaining({
        id: `${name}-${scope}`,
        parent: `audience-${scope}`,
        screen: `${name}-${scope}`,
        label: `${name}.settings`,
      });
    // Exact audiences: an own `screen` or `parent` would make them more than a group.
    expect(hub.navs).toEqual([
      audience("system", "shield", 10, SYSTEM_ADMIN),
      child("billing", "system"),
      child("notify", "system"),
      audience("tenant", "building", 20, ADMINS),
      child("billing", "tenant"),
      child("notify", "tenant"),
      audience("user", "user", 30, OPEN_TO_ALL),
      child("notify", "user"),
    ]);
  });

  test("a screen carries qualified keys, fields in mask.order, labels, layout and access", () => {
    const { fields, ...screen } = hubScreen(hub, "billing-tenant");
    expect(fields).toMatchObject({
      "stripe-key": { type: "text" },
      currency: { type: "select", options: ["eur", "usd"] },
    });
    expect(screen).toEqual({
      id: "billing-tenant",
      type: "configEdit",
      scope: "tenant",
      configKeys: {
        "stripe-key": "billing:config:stripe-key",
        currency: "billing:config:currency",
      },
      fieldLabels: { "stripe-key": "billing.stripe-key", currency: "billing.currency" },
      layout: {
        sections: [
          {
            title: "billing.settings",
            // Falls back to the audience sentence without a settings description.
            description: "config.settings.audience.tenant",
            fields: ["stripe-key", "currency"],
          },
        ],
        width: "full",
        variant: "settings-list",
      },
      access: ADMINS,
    });
  });

  // SystemAdmin sets the platform default, the tenant admin overrides it in the tenant row;
  // the two screens must gate differently or a tenant admin could edit the default.
  test("a tenant key also gets a SystemAdmin-only system screen, a user key no broader one", () => {
    const summary = hub.screens.flatMap((screen) =>
      screen.type === "configEdit"
        ? [[screen.id, screen.scope, Object.values(screen.configKeys), screen.access]]
        : [],
    );
    const fromAddress = ["notify:config:from-address"];
    const tenantKeys = ["billing:config:stripe-key", "billing:config:currency"];
    expect(summary).toHaveLength(hub.screens.length);
    expect(summary).toEqual([
      ["billing-system", "system", ["billing:config:api-key", ...tenantKeys], SYSTEM_ADMIN],
      ["notify-system", "system", fromAddress, SYSTEM_ADMIN],
      ["billing-tenant", "tenant", tenantKeys, ADMINS],
      ["notify-tenant", "tenant", fromAddress, ADMINS],
      ["notify-user", "user", ["notify:config:digest"], OPEN_TO_ALL],
    ]);
    // The synthesized reason must actually grant access, not just look configured.
    expect(isOpenToAllGranted(OPEN_TO_ALL)).toBe(true);
  });

  test("the settings workspace holds every generated nav, opens to the union of all write roles", () => {
    const { definition, navMembers } = hub.workspace ?? {};
    expect(definition).toMatchObject({
      id: "settings",
      label: "config.settings.title",
      access: OPEN_TO_ALL,
    });
    expect(definition?.default).toBeUndefined(); // never the login default
    expect(navMembers).toEqual(hub.navs.map((nav) => `config:nav:${nav.id}`).sort());
  });
});

describe("buildConfigFeatureSchema — access", () => {
  const open = createTenantConfig("text", { write: access.all, mask: { title: "mw.open" } });
  const gated = text("mw.gated");
  // Both orders: a short-circuit that only looks at the first rule would pass one of them.
  test.each<[string, Keys]>([
    ["first", { open, gated }],
    ["last", { gated, open }],
  ])("one openToAll key opens the whole gate when declared %s", (_order, keys) => {
    const hub = buildHub(feature("mixedwrite", keys));
    expect(hubScreen(hub, "mixedwrite-tenant").access).toEqual(OPEN_TO_ALL);
    expect(navById(hub, "audience-tenant")?.access).toEqual(OPEN_TO_ALL);
  });

  const machineOnly = createSystemConfig("text", { mask: { title: "i.token" } });
  test.each<[string, Keys]>([
    ["no key opts in via mask", { secret: createSystemConfig("text", {}) }],
    ["every masked key is machine-only", { token: machineOnly }],
  ])("returns empty, without workspace, when %s", (_case, keys) => {
    const hub = buildHub(feature("plain", keys));
    expect([hub.screens, hub.navs, hub.workspace]).toStrictEqual([[], [], undefined]);
  });

  // "system" is a machine role and never part of a human's gate.
  const write = [...access.system, ...access.systemAdmin];
  const machineKey = createSystemConfig("text", { write, mask: { title: "m.api-key" } });
  test.each<[string, Keys, string, { roles: string[] }]>([
    ["no key is world-writable", { key: gated }, "mixed-tenant", ADMINS],
    ["a machine-only key is masked too", { gated, machineOnly }, "mixed-tenant", ADMINS],
    ["a key names system and SystemAdmin", { machineKey }, "mixed-system", SYSTEM_ADMIN],
  ])("screen and workspace stay gated to human roles when %s", (_case, keys, id, expected) => {
    const hub = buildHub(feature("mixed", keys));
    expect(hubScreen(hub, id).access).toEqual(expected);
    expect(new Set(rolesOf(hub.workspace?.definition.access))).toEqual(new Set(expected.roles));
  });
});

describe("buildConfigFeatureSchema — cross-feature group", () => {
  const grouped = (name: string, key: string, group: string, title: string) =>
    feature(name, { [key]: createTenantConfig("boolean", { group, mask: { title } }) });

  test("two features sharing a group bucket under one screen/nav per scope, not two", () => {
    const hub = buildHub(
      grouped("time-tracking", "enabled", "bmc-settings", "bmc.time-tracking-enabled"),
      grouped("auto-protocol", "enabled", "bmc-settings", "bmc.auto-protocol-enabled"),
    );
    expect(idsOf(hub.screens)).toEqual(["bmc-settings-system", "bmc-settings-tenant"]);
    expect(hub.navs.filter((nav) => nav.id === "bmc-settings-tenant")).toHaveLength(1);
    // Neither feature owns the group name, so field ids get the owning feature as prefix.
    expect(hubScreen(hub, "bmc-settings-tenant").configKeys).toEqual({
      "time-tracking-enabled": "time-tracking:config:enabled",
      "auto-protocol-enabled": "auto-protocol:config:enabled",
    });
  });

  test("same group + colliding owner-prefixed field id throws instead of overwriting", () => {
    // "a-b" + key "x" and "a" + key "b-x" both produce the field id "a-b-x".
    const ab = grouped("a-b", "x", "shared", "ab.x");
    const a = grouped("a", "bX", "shared", "a.b-x");
    expect(() => buildHub(ab, a)).toThrow(/both resolve to field id "a-b-x"/);
  });

  test("group unset → buckets under the owning feature, plain shortKey", () => {
    const { configKeys } = tenantScreen("ungrouped", { flag: text("u.flag") });
    expect(configKeys).toEqual({ flag: "ungrouped:config:flag" });
  });

  // Kebab-case is promised regardless of `mask`, so the check runs before the mask gate.
  test.each([
    ["a masked key", { title: "bg.flag" }],
    ["a maskless key", undefined],
  ])("non-kebab group on %s throws at schema-build time", (_case, mask) => {
    const flag = createTenantConfig("boolean", { group: "Not Kebab!", mask });
    expect(() => buildHub(feature("badgroup", { flag }))).toThrow(/kebab-case/);
  });
});

describe("buildConfigFeatureSchema — the field a key derives", () => {
  const eur = { kind: "literal", code: "EUR" } as const;
  const mask = { title: "app.key" };

  test.each<[string, Keys[string], object]>([
    [
      "config bounds, so the input can validate them",
      createTenantConfig("number", { bounds: { min: 1, max: 1000 }, mask }),
      { type: "number", min: 1, max: 1000 },
    ],
    [
      "a money field with the key's currency",
      createTenantConfig("number", { currency: eur, mask }),
      { type: "money", currency: eur },
    ],
    [
      "a number field without a currency",
      createTenantConfig("number", { mask }),
      { type: "number" },
    ],
    [
      "write-only for a secrets-backed text",
      createTenantConfig("text", { backing: "secrets", mask }),
      { type: "text", writeOnly: true },
    ],
    [
      "write-only for an encrypted text",
      createTenantConfig("text", { encrypted: true, mask }),
      { type: "text", writeOnly: true },
    ],
    [
      "multiline from the mask",
      createTenantConfig("text", { mask: { ...mask, multiline: true } }),
      { type: "text", multiline: true },
    ],
    [
      "the key's format",
      createTenantConfig("text", { format: "iban", mask }),
      { type: "text", format: "iban" },
    ],
  ])("%s", (_case, key, expected) => {
    expect(tenantScreen("app", { key }).fields["key"]).toMatchObject(expected);
  });

  test("a plain text key is neither write-only nor multiline and has no format", () => {
    const field = tenantScreen("app", { key: text("app.key") }).fields["key"];
    expect(field).toMatchObject({ type: "text" });
    for (const key of ["writeOnly", "multiline", "format"]) expect(field).not.toHaveProperty(key);
  });
});

describe("buildConfigFeatureSchema — descriptions, sections and layout from the mask", () => {
  const settingsDescription = { "app.settings.description": { en: "Manage settings." } };

  test("a declared settings description heads the section, the audience sentence the screen", () => {
    const screen = tenantScreen("app", { note: text("app.note") }, settingsDescription);
    expect(screen.layout.sections).toMatchObject([{ description: "app.settings.description" }]);
    expect(screen.description).toBe("config.settings.audience.tenant");
  });

  test("mask.description is exposed per field, the audience sentence heads the section", () => {
    const mask = { title: "app.max-upload", description: "app.max-upload.help" };
    const screen = tenantScreen("app", { maxUpload: createTenantConfig("number", { mask }) });
    expect(screen.fieldDescriptions).toEqual({ "max-upload": "app.max-upload.help" });
    expect(screen.layout.sections).toMatchObject([
      { description: "config.settings.audience.tenant" },
    ]);
  });

  test("a readOnly key stays in the layout as read-only field, other keys stay plain", () => {
    const plan = createTenantConfig("text", { mask: { title: "app.plan", readOnly: true } });
    const screen = tenantScreen("app", { plan, note: text("app.note") });
    expect(screen.layout.sections).toMatchObject([
      { fields: ["note", { field: "plan", readOnly: true }] },
    ]);
    expect(screen.configKeys["plan"]).toBe("app:config:plan");
  });

  test("a readOnly key cannot be required", () => {
    const mask = { title: "app.plan", readOnly: true };
    const plan = createTenantConfig("text", { required: true, mask });
    expect(() => tenantScreen("app", { plan })).toThrow(/mask\.readOnly and required/);
  });

  test("a compact mask makes the generated screen compact, others stay default", () => {
    const email = createTenantConfig("text", { mask: { title: "app.email", compact: true } });
    expect(tenantScreen("app", { email }).compact).toBe(true);
    expect(tenantScreen("app", { note: text("app.note") }).compact).toBeUndefined();
  });

  const inSection = (section: string, order = 0) =>
    createTenantConfig("text", { mask: { title: "app.key", section, order } });

  test("keys sharing mask.section get their own titled section after the default one", () => {
    const keys = {
      whatsappOn: inSection("app.whatsapp", 2),
      whatsappPhone: inSection("app.whatsapp", 1),
      email: text("app.email"),
    };
    expect(tenantScreen("app", keys).layout.sections).toMatchObject([
      { title: "app.settings", fields: ["email"] },
      { title: "app.whatsapp", fields: ["whatsapp-phone", "whatsapp-on"] },
    ]);
  });

  test("without a default section its description moves to the first generated one", () => {
    const keys = { a: inSection("app.one"), b: inSection("app.two") };
    expect(tenantScreen("app", keys, settingsDescription).layout.sections).toEqual([
      { title: "app.one", description: "app.settings.description", fields: ["a"] },
      { title: "app.two", fields: ["b"] },
    ]);
  });
});

describe("buildConfigFeatureSchema — preview", () => {
  const withPreview = (fields: readonly string[], group?: string) => {
    const preview = { title: "app.preview", emptyHint: "app.preview.empty", head: [{ fields }] };
    return createTenantConfig("text", { group, mask: { title: "app.street", preview } });
  };
  const cityName = text("app.city");

  test("camelCase key names resolve to the screen's kebab field ids", () => {
    const streetName = withPreview(["streetName", "cityName"]);
    const screen = tenantScreen("letters", { streetName, cityName });
    expect(screen.preview?.head).toEqual([{ fields: ["street-name", "city-name"] }]);
    expect(Object.keys(screen.fields)).toEqual(["city-name", "street-name"]);
  });

  test("keys of a cross-feature group resolve to the owner-prefixed field id", () => {
    const group = "shared-letters";
    const hub = buildHub(
      feature("alpha", { streetName: withPreview(["streetName", "cityName"], group) }),
      feature("beta", {
        cityName: createTenantConfig("text", { group, mask: { title: "b.city" } }),
      }),
    );
    const screen = hubScreen(hub, "shared-letters-tenant");
    expect(screen.preview?.head).toEqual([{ fields: ["alpha-street-name", "beta-city-name"] }]);
    expect(Object.keys(screen.fields)).toEqual(["beta-city-name", "alpha-street-name"]);
  });

  test("a field name that is no key of the screen fails the build with screen and name", () => {
    const keys = { street: withPreview(["street", "zip"]), cityName };
    expect(() => tenantScreen("letters", keys)).toThrow(/screen "letters:letters-\w+".*"zip"/);
  });
});

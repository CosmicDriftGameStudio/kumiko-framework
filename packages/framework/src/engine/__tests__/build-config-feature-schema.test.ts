import { describe, expect, test } from "bun:test";
import { buildConfigFeatureSchema } from "../build-config-feature-schema.ts";
import {
  access,
  createSystemConfig,
  createTenantConfig,
  createUserConfig,
} from "../config-helpers.ts";
import { defineFeature } from "../define-feature.ts";
import { createRegistry } from "../registry.ts";
import { isOpenToAllGranted } from "../types/handlers.ts";
import type { ConfigEditScreenDefinition } from "../types/screen.ts";
import { screenOf } from "./boot-fixtures.ts";

type Registrar = Parameters<Parameters<typeof defineFeature>[1]>[0];
type Keys = Parameters<Registrar["config"]>[0]["keys"];
type Schema = ReturnType<typeof buildConfigFeatureSchema>;
type Access = ConfigEditScreenDefinition["access"];

const feature = (name: string, keys: Keys, translations?: Record<string, { en: string }>) =>
  defineFeature(name, (r) => {
    if (translations) r.translations({ keys: translations });
    r.config({ keys });
  });
const build = (name: string, keys: Keys, translations?: Record<string, { en: string }>) =>
  buildConfigFeatureSchema(createRegistry([feature(name, keys, translations)]));
const text = (title: string) => createTenantConfig("text", { mask: { title } });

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
const schema = buildConfigFeatureSchema(createRegistry([billing, notify]));

const configScreen = (id: string, from: Schema = schema) =>
  screenOf(from.screens, id, "configEdit");
const navById = (id: string, from: Schema = schema) => from.navs.find((n) => n.id === id);
const sectionsOf = (id: string, from?: Schema) => configScreen(id, from).layout.sections;
const rolesOf = (rule: Access) => (rule && "roles" in rule ? rule.roles : []);
const allConfigKeys = () =>
  schema.screens.flatMap((x) => (x.type === "configEdit" ? Object.values(x.configKeys) : []));
const OPEN_TO_ALL = {
  openToAll: {
    reason:
      'config key declares the "all" role, so every signed-in user of the tenant may read/write it',
  },
};
const ADMIN_ROLES = ["Admin", "SystemAdmin", "TenantAdmin"];

describe("buildConfigFeatureSchema — structure", () => {
  test("emits one audience parent per present scope + one child per (feature × scope)", () => {
    expect(navById("audience-system")).toBeDefined();
    expect(navById("audience-tenant")).toBeDefined();
    expect(navById("audience-user")).toBeDefined();
    // Tenant keys span system too, so notify-system exists.
    expect(schema.screens.map((s) => s.id).sort()).toEqual([
      "billing-system",
      "billing-tenant",
      "notify-system",
      "notify-tenant",
      "notify-user",
    ]);
    expect(schema.navs).toHaveLength(8); // 3 audiences + 5 children
  });

  test("audience parents are grouping nodes (no screen) ordered system<tenant<user", () => {
    const sys = navById("audience-system");
    const ten = navById("audience-tenant");
    const usr = navById("audience-user");
    expect(sys?.screen).toBeUndefined();
    expect(sys?.parent).toBeUndefined();
    expect(ten?.label).toBe("config.settings.tenant");
    expect(sys?.icon).toBe("shield");
    expect(ten?.icon).toBe("building");
    expect(usr?.icon).toBe("user");
    expect(sys?.order ?? 0).toBeLessThan(ten?.order ?? 0);
    expect(ten?.order ?? 0).toBeLessThan(usr?.order ?? 0);
  });

  test("child nav points to its screen under the right audience parent", () => {
    expect(navById("billing-tenant")).toMatchObject({
      parent: "audience-tenant",
      screen: "billing-tenant",
      label: "billing.settings",
    });
  });

  test("screen carries qualified configKeys, field types, and mask.title as fieldLabels", () => {
    const s = configScreen("billing-tenant");
    expect(s.scope).toBe("tenant");
    expect(s.configKeys).toEqual({
      "stripe-key": "billing:config:stripe-key",
      currency: "billing:config:currency",
    });
    expect(s.fields["stripe-key"]?.type).toBe("text");
    expect(s.fields["currency"]).toMatchObject({ type: "select", options: ["eur", "usd"] });
    expect(s.fieldLabels).toEqual({
      "stripe-key": "billing.stripe-key",
      currency: "billing.currency",
    });
  });

  test("fields are ordered by mask.order; section title is the feature group key", () => {
    const sections = sectionsOf("billing-tenant");
    expect(sections).toHaveLength(1);
    expect(sections[0]).toMatchObject({
      title: "billing.settings",
      fields: ["stripe-key", "currency"],
    });
  });

  test("screen layout renders full-width", () => {
    expect(configScreen("billing-tenant").layout.width).toBe("full");
  });

  test("section falls back to the audience sentence without a settings description", () => {
    expect(sectionsOf("billing-tenant")[0]).toMatchObject({
      description: "config.settings.audience.tenant",
    });
    expect(configScreen("billing-tenant").description).toBeUndefined();
  });

  test("configEdit screens use the settings-list layout variant", () => {
    expect(configScreen("billing-tenant").layout.variant).toBe("settings-list");
  });

  test("section carries description when '<feature>.settings.description' is declared", () => {
    const out = build(
      "described",
      { flag: createTenantConfig("boolean", { mask: { title: "described.flag" } }) },
      { "described.settings.description": { en: "Manage settings." } },
    );
    expect(sectionsOf("described-tenant", out)[0]).toMatchObject({
      description: "described.settings.description",
    });
    expect(configScreen("described-tenant", out).description).toBe(
      "config.settings.audience.tenant",
    );
  });

  test("excludes unmasked keys and computed keys", () => {
    const own = Object.keys(configScreen("billing-tenant").configKeys);
    expect(own).not.toContain("internal-flag");
    expect(own).not.toContain("derived");
    expect(allConfigKeys()).not.toContain("billing:config:internal-flag");
    expect(allConfigKeys()).not.toContain("billing:config:derived");
  });
});

describe("buildConfigFeatureSchema — per-role cascade (system > tenant > user)", () => {
  // SystemAdmin sets the platform default, the tenant admin overrides it in the tenant row;
  // the two screens must gate differently or a tenant admin could edit the default.
  test("a tenant-home key yields a SystemAdmin-only system screen AND a tenant screen", () => {
    const sysScreen = configScreen("notify-system");
    expect(sysScreen.scope).toBe("system");
    expect(sysScreen.configKeys).toEqual({ "from-address": "notify:config:from-address" });
    expect(sysScreen.access).toEqual({ roles: ["SystemAdmin"] });
    expect(rolesOf(sysScreen.access)).not.toContain("TenantAdmin");
    expect(rolesOf(sysScreen.access)).not.toContain("Admin");

    const tenScreen = configScreen("notify-tenant");
    expect(tenScreen.scope).toBe("tenant");
    expect(tenScreen.configKeys).toEqual({ "from-address": "notify:config:from-address" });
    expect(tenScreen.access).toEqual({ roles: ["TenantAdmin", "Admin", "SystemAdmin"] });
    expect(navById("audience-system")?.access).toEqual({ roles: ["SystemAdmin"] });
  });

  test("the system screen co-groups system-home keys with elevated tenant keys", () => {
    const s = configScreen("billing-system");
    expect(Object.keys(s.configKeys).sort()).toEqual(["api-key", "currency", "stripe-key"]);
    expect(s.access).toEqual({ roles: ["SystemAdmin"] });
  });

  test("a machine-only system key (write ['system']) never reaches the human hub", () => {
    expect(allConfigKeys()).not.toContain("billing:config:platform-fee");
    expect(schema.screens.some((s) => s.id === "billing-system" && "scope" in s)).toBe(true);
  });

  test("a user-home `all`-writable key stays at user scope — no broader default screen", () => {
    expect(configScreen("notify-user").scope).toBe("user");
    expect(allConfigKeys().filter((v) => v === "notify:config:digest")).toHaveLength(1);
  });
});

describe("buildConfigFeatureSchema — machine-role does not leak into screen access", () => {
  test("write ['system','SystemAdmin'] yields a SystemAdmin-only screen (no 'system')", () => {
    const write = [...access.system, ...access.systemAdmin];
    const out = build("mixed", {
      apiKey: createSystemConfig("text", { write, mask: { title: "mixed.api-key" } }),
    });
    const screen = configScreen("mixed-system", out);
    expect(screen.access).toEqual({ roles: ["SystemAdmin"] });
    expect(rolesOf(screen.access)).not.toContain("system");
  });
});

describe("buildConfigFeatureSchema — access + workspace", () => {
  test("home-scope screens union write roles; an `all`-writable group becomes openToAll", () => {
    expect(configScreen("billing-tenant").access).toEqual({
      roles: ["TenantAdmin", "Admin", "SystemAdmin"],
    });
    const notifyUserAccess = configScreen("notify-user").access;
    expect(notifyUserAccess).toEqual(OPEN_TO_ALL);
    // The synthesized reason must actually grant access, not just look configured.
    expect(notifyUserAccess !== undefined && isOpenToAllGranted(notifyUserAccess)).toBe(true);
  });

  const open = createTenantConfig("text", { write: access.all, mask: { title: "mw.open" } });
  const gated = text("mw.gated");
  // Both orders: a short-circuit that only looks at the first rule would pass one of them.
  test.each<[string, Keys]>([
    ["first", { open, gated }],
    ["last", { gated, open }],
  ])("one openToAll key opens the whole gate when declared %s", (_order, keys) => {
    const out = build("mixedwrite", keys);
    expect(configScreen("mixedwrite-tenant", out).access).toEqual(OPEN_TO_ALL);
    expect(navById("audience-tenant", out)?.access).toEqual(OPEN_TO_ALL);
  });

  const machineOnly = createSystemConfig("text", { mask: { title: "i.token" } });
  test.each<[string, Keys]>([
    ["no key opts in via mask", { secret: createSystemConfig("text", {}) }],
    ["every masked key is machine-only", { token: machineOnly }],
  ])("returns empty, without workspace, when %s", (_case, keys) => {
    const empty = build("plain", keys);
    expect(empty.screens).toHaveLength(0);
    expect(empty.navs).toHaveLength(0);
    expect(empty.workspace).toBeUndefined();
  });

  test("emits a settings workspace with qualified navMembers over every generated nav", () => {
    const ws = schema.workspace;
    expect(ws).toBeDefined();
    expect(ws?.definition.id).toBe("settings");
    expect(ws?.definition.label).toBe("config.settings.title");
    expect(ws?.definition.default).toBeUndefined(); // never the login default
    expect(ws?.navMembers).toEqual(schema.navs.map((n) => `config:nav:${n.id}`).sort());
  });

  test("workspace access is the union of write roles across all hub keys", () => {
    expect(schema.workspace?.definition.access).toEqual(OPEN_TO_ALL);
  });

  test("workspace access stays role-gated when no hub key is world-writable", () => {
    const out = build("adminonly", { apiKey: text("a.key") });
    expect([...rolesOf(out.workspace?.definition.access)].sort()).toEqual(ADMIN_ROLES);
  });

  test("workspace access excludes 'system' when a machine-only key is masked", () => {
    const out = build("mixedhub", {
      label: text("m.label"),
      internalFlag: createSystemConfig("boolean", { mask: { title: "m.flag" } }),
    });
    const acc = out.workspace?.definition.access;
    expect(acc).toBeDefined();
    expect(rolesOf(acc)).not.toContain("system");
    expect([...rolesOf(acc)].sort()).toEqual(ADMIN_ROLES);
  });
});

describe("buildConfigFeatureSchema — cross-feature group", () => {
  const grouped = (name: string, key: string, group: string, title: string) =>
    feature(name, { [key]: createTenantConfig("boolean", { group, mask: { title } }) });

  test("two features sharing a group bucket under one screen/nav per scope, not two", () => {
    const out = buildConfigFeatureSchema(
      createRegistry([
        grouped("time-tracking", "enabled", "bmc-settings", "bmc.time-tracking-enabled"),
        grouped("auto-protocol", "enabled", "bmc-settings", "bmc.auto-protocol-enabled"),
      ]),
    );
    expect(out.screens.filter((s) => s.id === "bmc-settings-tenant")).toHaveLength(1);
    expect(out.navs.filter((n) => n.id === "bmc-settings-tenant")).toHaveLength(1);
    // Neither feature owns the group name, so field ids get the owning feature as prefix.
    expect(configScreen("bmc-settings-tenant", out).configKeys).toEqual({
      "time-tracking-enabled": "time-tracking:config:enabled",
      "auto-protocol-enabled": "auto-protocol:config:enabled",
    });
  });

  test("same group + colliding owner-prefixed field id throws instead of overwriting", () => {
    // "a-b" + key "x" and "a" + key "b-x" both produce the field id "a-b-x".
    const ab = grouped("a-b", "x", "shared", "ab.x");
    const a = grouped("a", "bX", "shared", "a.b-x");
    expect(() => buildConfigFeatureSchema(createRegistry([ab, a]))).toThrow(
      /both resolve to field id "a-b-x"/,
    );
  });

  test("group unset → buckets under the owning feature, plain shortKey", () => {
    const flag = createTenantConfig("boolean", { mask: { title: "u.flag" } });
    expect(configScreen("ungrouped-tenant", build("ungrouped", { flag })).configKeys).toEqual({
      flag: "ungrouped:config:flag",
    });
  });

  // Kebab-case is promised regardless of `mask`, so the check runs before the mask gate.
  test.each([
    ["a masked key", { title: "bg.flag" }],
    ["a maskless key", undefined],
  ])("non-kebab group on %s throws at schema-build time", (_case, mask) => {
    const flag = createTenantConfig("boolean", { group: "Not Kebab!", mask });
    expect(() => build("badgroup", { flag })).toThrow(/kebab-case/);
  });
});

describe("buildConfigFeatureSchema — number bounds and descriptions", () => {
  const limits = build("limits", {
    maxUpload: createTenantConfig("number", {
      write: access.roles("TenantAdmin"),
      bounds: { min: 1, max: 1000 },
      mask: { title: "limits.max-upload", description: "limits.max-upload.help" },
    }),
  });

  test("config bounds reach the generated number field so the input can validate them", () => {
    const { fields } = configScreen("limits-tenant", limits);
    expect(fields["max-upload"]).toMatchObject({ type: "number", min: 1, max: 1000 });
  });

  test("mask.description is exposed per field, the audience sentence heads the section", () => {
    expect(configScreen("limits-tenant", limits).fieldDescriptions).toEqual({
      "max-upload": "limits.max-upload.help",
    });
    expect(sectionsOf("limits-tenant", limits)[0]).toMatchObject({
      description: "config.settings.audience.tenant",
    });
  });
});

describe("buildConfigFeatureSchema — money keys", () => {
  const eur = { kind: "literal", code: "EUR" } as const;
  const budgets = build("budgets", {
    monthlyLimit: createTenantConfig("number", {
      currency: eur,
      mask: { title: "budgets.limit" },
    }),
    retries: createTenantConfig("number", { mask: { title: "budgets.retries" } }),
  });

  test("a number key with currency derives a money field carrying that currency", () => {
    const { fields } = configScreen("budgets-tenant", budgets);
    expect(fields["monthly-limit"]).toMatchObject({ type: "money", currency: eur });
  });

  test("a number key without currency stays a number field", () => {
    const { fields } = configScreen("budgets-tenant", budgets);
    expect(fields["retries"]).toMatchObject({ type: "number" });
  });
});

describe("buildConfigFeatureSchema — secret keys are write-only", () => {
  const systemText = (title: string, extra: { backing?: "secrets"; encrypted?: boolean } = {}) =>
    createSystemConfig("text", { write: access.systemAdmin, ...extra, mask: { title } });

  test("secrets-backed and encrypted text keys derive writeOnly fields, plain text not", () => {
    const vault = build("vault", {
      stripeSecret: systemText("vault.stripe-secret", { backing: "secrets" }),
      encryptedToken: systemText("vault.encrypted-token", { encrypted: true }),
      displayName: systemText("vault.display-name"),
    });
    const { fields } = configScreen("vault-system", vault);
    expect(fields["stripe-secret"]).toMatchObject({ type: "text", writeOnly: true });
    expect(fields["encrypted-token"]).toMatchObject({ type: "text", writeOnly: true });
    expect(fields["display-name"]).not.toHaveProperty("writeOnly");
  });
});

describe("buildConfigFeatureSchema — mask.readOnly", () => {
  const plan = (title: string, required?: boolean) =>
    createTenantConfig("text", { required, mask: { title, readOnly: true } });

  test("a readOnly key stays in the layout as read-only field, other keys stay plain", () => {
    const out = build("status", { plan: plan("status.plan"), note: text("status.note") });
    const specs = sectionsOf("status-tenant", out).flatMap((s) => ("fields" in s ? s.fields : []));
    expect(specs).toContainEqual({ field: "plan", readOnly: true });
    expect(specs).toContain("note");
    expect(configScreen("status-tenant", out).configKeys["plan"]).toBe("status:config:plan");
  });

  test("a readOnly key cannot be required", () => {
    expect(() => build("broken", { plan: plan("broken.plan", true) })).toThrow(
      /mask\.readOnly and required/,
    );
  });
});

describe("buildConfigFeatureSchema — mask.compact and mask.section", () => {
  const whatsapp = (title: string, order: number) => ({
    title,
    section: "alerts.whatsapp",
    order,
  });
  const hub = build("alerts", {
    email: createTenantConfig("text", { mask: { title: "alerts.email", compact: true } }),
    whatsappPhone: createTenantConfig("text", { mask: whatsapp("alerts.phone", 1) }),
    whatsappOn: createTenantConfig("boolean", { mask: whatsapp("alerts.on", 2) }),
  });

  test("a compact mask makes the generated screen compact, others stay default", () => {
    expect(configScreen("alerts-tenant", hub).compact).toBe(true);
    expect(configScreen("notify-tenant").compact).toBeUndefined();
  });

  test("keys sharing mask.section get their own titled section after the default one", () => {
    expect(sectionsOf("alerts-tenant", hub)).toMatchObject([
      { title: "alerts.settings", fields: ["email"] },
      { title: "alerts.whatsapp", fields: ["whatsapp-phone", "whatsapp-on"] },
    ]);
  });
});

describe("buildConfigFeatureSchema — all keys sectioned", () => {
  test("the base section's description moves to the first generated section", () => {
    const inSection = (title: string, section: string) =>
      createTenantConfig("text", { mask: { title, section } });
    const out = build(
      "sectioned",
      {
        a: inSection("sectioned.a", "sectioned.one"),
        b: inSection("sectioned.b", "sectioned.two"),
      },
      { "sectioned.settings.description": { en: "All about it." } },
    );
    const sections = sectionsOf("sectioned-tenant", out);
    expect(sections).toMatchObject([
      { title: "sectioned.one", description: "sectioned.settings.description" },
      { title: "sectioned.two" },
    ]);
    expect(sections[1]).not.toHaveProperty("description");
  });
});

describe("mask.multiline", () => {
  test("a multiline text key derives a multiline text field, others stay single-line", () => {
    const out = build("notes", {
      address: createTenantConfig("text", { mask: { title: "notes.address", multiline: true } }),
      phone: text("notes.phone"),
    });
    const { fields } = configScreen("notes-tenant", out);
    expect(fields["address"]).toMatchObject({ type: "text", multiline: true });
    expect(fields["phone"]).toMatchObject({ type: "text" });
    expect(fields["phone"]).not.toHaveProperty("multiline");
  });
});

describe("key format", () => {
  test("the key's format lands on the derived text field", () => {
    const out = build("bank", {
      iban: createTenantConfig("text", { format: "iban", mask: { title: "bank.iban" } }),
      note: text("bank.note"),
    });
    const { fields } = configScreen("bank-tenant", out);
    expect(fields["iban"]).toMatchObject({ type: "text", format: "iban" });
    expect(fields["note"]).toMatchObject({ type: "text" });
    expect(fields["note"]).not.toHaveProperty("format");
  });
});

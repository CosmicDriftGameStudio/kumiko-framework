import { describe, expect, spyOn, test } from "bun:test";
import { consoleCallsFromNamespace } from "@cosmicdrift/kumiko-testing/helpers";
import { findNonJsonSafePath } from "../app-schema-json-safety.ts";
import { validateBoot } from "../boot-validator.ts";
import { buildAppSchema } from "../build-app-schema.ts";
import { SETTINGS_HUB_FEATURE, SETTINGS_HUB_WORKSPACE } from "../build-config-feature-schema.ts";
import { access, createSystemConfig, createTenantConfig } from "../config-helpers.ts";
import { defineFeature } from "../define-feature.ts";
import { createRegistry } from "../registry.ts";

// A feature that opts config keys into the Settings-Hub via `mask`. platformFee
// is a system-home key with a human writer (SystemAdmin); stripeKey is tenant-
// home but its admin write-set cascades it up to the Plattform screen too.
const billing = defineFeature("billing", (r) => {
  r.config({
    keys: {
      stripeKey: createTenantConfig("text", { mask: { title: "billing.stripe-key" } }),
      platformFee: createSystemConfig("number", {
        write: access.systemAdmin,
        mask: { title: "billing.platform-fee" },
      }),
    },
  });
});

// A config key WITHOUT mask — internal plumbing, must not surface a hub.
const plain = defineFeature("plain", (r) => {
  r.config({ keys: { secret: createSystemConfig("text", {}) } });
});

const plaintext = {
  type: "text",
  allowPlaintext: "test fixture value, not personal data",
} as const;

function configFeature(app: ReturnType<typeof buildAppSchema>) {
  return app.features.filter((f) => f.featureName === SETTINGS_HUB_FEATURE);
}

// An app with its own workspace, optionally placing the generated audience parents inline by
// referencing config:nav:audience-<scope>.
function placingShell(...audienceScopes: string[]) {
  return defineFeature("shell", (r) => {
    r.entity({ name: "thing", fields: { label: plaintext } });
    r.screen({ id: "home", type: "entityList", entity: "thing", columns: ["label"] });
    r.nav({ id: "home", label: "Home", screen: "home" });
    r.workspace({
      id: "main",
      label: "Main",
      nav: ["shell:nav:home", ...audienceScopes.map((s) => `config:nav:audience-${s}`)],
    });
  });
}

const placing = (...audienceScopes: string[]) =>
  createRegistry([placingShell(...audienceScopes), billing]);

function workspaceNavs(app: ReturnType<typeof buildAppSchema>, id: string): readonly string[] {
  const ws = app.workspaces?.find((w) => w.definition.id === id);
  if (ws === undefined) throw new Error(`no workspace "${id}"`);
  return ws.navMembers;
}

describe("buildAppSchema — Settings-Hub wiring", () => {
  test("app WITHOUT workspaces: hub screens/navs appear, app stays in no-filter mode", () => {
    const app = buildAppSchema(createRegistry([billing]));

    // A workspace-less app must NOT gain workspaces, else the renderer flips into filter mode.
    expect(app.workspaces).toBeUndefined();

    const config = configFeature(app);
    expect(config).toHaveLength(1); // exactly one FeatureSchema, no duplicate
    // billing has a tenant + a system masked key: two configEdit screens, two audience parents
    expect(config[0]?.screens.map((s) => s.id).sort()).toEqual([
      "billing-system",
      "billing-tenant",
    ]);
    expect(config[0]?.navs?.map((n) => n.id).sort()).toEqual([
      "audience-system",
      "audience-tenant",
      "billing-system",
      "billing-tenant",
    ]);
  });

  test("app WITH workspaces: originals kept + synthetic settings workspace appended", () => {
    const app = buildAppSchema(placing());

    expect(app.workspaces).toBeDefined();
    expect(app.workspaces?.map((w) => w.definition.id).sort()).toEqual([
      "main",
      SETTINGS_HUB_WORKSPACE,
    ]);
    const settings = workspaceNavs(app, SETTINGS_HUB_WORKSPACE);
    expect(settings).toContain("config:nav:audience-tenant");
    expect(settings).toContain("config:nav:billing-tenant");
    expect(workspaceNavs(app, "main")).toEqual(["shell:nav:home"]);
  });

  test("merges into an existing `config` feature instead of duplicating it", () => {
    // Stand-in for the config bundled feature, which already owns a screen and nav.
    const configBundled = defineFeature(SETTINGS_HUB_FEATURE, (r) => {
      r.entity({ name: "config-value", fields: { value: plaintext } });
      r.screen({ id: "existing", type: "entityList", entity: "config-value", columns: ["value"] });
      r.nav({ id: "existing", label: "Existing", screen: "existing" });
    });

    const config = configFeature(buildAppSchema(createRegistry([configBundled, billing])));

    expect(config).toHaveLength(1);
    const screenIds = config[0]?.screens.map((s) => s.id);
    expect(screenIds).toContain("existing");
    expect(screenIds).toContain("billing-tenant");
    const navIds = config[0]?.navs?.map((n) => n.id);
    expect(navIds).toContain("existing");
    expect(navIds).toContain("audience-tenant");
  });

  test("non-breaking: config keys WITHOUT mask leave the schema hub-free", () => {
    const app = buildAppSchema(createRegistry([plain]));
    expect(app.workspaces).toBeUndefined();
    // "plain" is not named "config", so no config FeatureSchema is synthesized at all.
    expect(configFeature(app)).toHaveLength(0);
  });

  test("generated hub output (with workspace) stays JSON-safe", () => {
    expect(findNonJsonSafePath(buildAppSchema(placing()), "app")).toBeNull();
  });
});

describe("buildAppSchema — Settings-Hub inline placement", () => {
  test("a referenced audience parent gets that audience's children expanded in", () => {
    const main = workspaceNavs(buildAppSchema(placing("system")), "main");
    expect(main).toContain("config:nav:audience-system");
    expect(main).toContain("config:nav:billing-system");
    expect(main).toContain("shell:nav:home");
  });

  test("placing every audience suppresses the standalone settings switcher", () => {
    const app = buildAppSchema(placing("system", "tenant"));
    expect(app.workspaces?.map((w) => w.definition.id).sort()).toEqual(["main"]);
    const main = workspaceNavs(app, "main");
    expect(main).toContain("config:nav:billing-system");
    expect(main).toContain("config:nav:billing-tenant");
  });

  test("partial placement keeps un-placed audiences in the standalone tab", () => {
    const settings = workspaceNavs(buildAppSchema(placing("system")), SETTINGS_HUB_WORKSPACE);
    expect(settings).toContain("config:nav:audience-tenant");
    expect(settings).toContain("config:nav:billing-tenant");
    // the placed (system) audience is NOT duplicated into the standalone tab
    expect(settings).not.toContain("config:nav:audience-system");
    expect(settings).not.toContain("config:nav:billing-system");
  });

  test("an app that places NO audience keeps the standalone tab whole", () => {
    const settings = workspaceNavs(buildAppSchema(placing()), SETTINGS_HUB_WORKSPACE);
    expect(settings).toContain("config:nav:audience-system");
    expect(settings).toContain("config:nav:audience-tenant");
  });

  test("boot validation exempts the generated audience nav QNs but still catches typos", () => {
    const ok = defineFeature("ok", (r) => {
      r.config({ keys: { fee: createSystemConfig("number", { mask: { title: "ok.fee" } }) } });
      r.workspace({ id: "w", label: "W", nav: ["config:nav:audience-system"] });
      // mask.title is required, so this raw boot needs its translation.
      r.translations({ keys: { "ok.fee": { en: "Fee" } } });
    });
    expect(() => validateBoot([ok])).not.toThrow();

    const typo = defineFeature("typo", (r) => {
      r.config({ keys: { fee: createSystemConfig("number", { mask: { title: "t.fee" } }) } });
      r.workspace({ id: "w", label: "W", nav: ["config:nav:audience-systemm"] });
    });
    expect(() => validateBoot([typo])).toThrow(/references nav "config:nav:audience-systemm"/);
  });
});

// billing has only system+tenant keys, so audience-user is never generated: the reference still
// boots but renders invisibly, hence the development warning.
describe("buildAppSchema — development warning for a dangling audience reference", () => {
  function warnsFor(scope: string): string[] {
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    try {
      buildAppSchema(placing(scope), { authoringWarnings: true });
      return warn.mock.calls.map((c) => String(c[0]));
    } finally {
      warn.mockRestore();
    }
  }

  test("referencing a never-generated audience warns (dangling-ref)", () => {
    expect(
      warnsFor("user").some(
        (m) => m.includes("config:nav:audience-user") && m.includes("nie generiert"),
      ),
    ).toBe(true);
  });

  test("referencing a generated audience does NOT trigger the dangling warning", () => {
    expect(warnsFor("tenant").some((m) => m.includes("nie generiert"))).toBe(false);
  });

  test("authoring warnings are off by default — tests/prod boot stay silent", () => {
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    try {
      buildAppSchema(placing("system"));
      expect(consoleCallsFromNamespace(warn, "kumiko")).toHaveLength(0);
    } finally {
      warn.mockRestore();
    }
  });
});

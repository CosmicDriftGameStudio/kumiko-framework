import { describe, expect, spyOn, test } from "bun:test";
import { consoleCallsFromNamespace } from "@cosmicdrift/kumiko-testing/helpers";
import type { AppSchema } from "../../ui-types/index.ts";
import { findNonJsonSafePath } from "../app-schema-json-safety.ts";
import { SETTINGS_HUB_FEATURE, SETTINGS_HUB_WORKSPACE } from "../build-config-feature-schema.ts";
import { createSystemConfig, createTenantConfig } from "../config-helpers.ts";
import { defineFeature } from "../define-feature.ts";
import { projectAppSchemaForRoles } from "../project-app-schema-for-roles.ts";
import { appSchemaOf, featureOf, idsOf, maskedBilling } from "./_schema-fixtures.ts";
import { listScreen, rawBooting, screenOf, stubQuery, textEntity } from "./boot-fixtures.ts";

const hubsOf = (app: AppSchema) =>
  app.features.filter((feature) => feature.featureName === SETTINGS_HUB_FEATURE);

// An app with its own workspace, optionally placing the generated audience parents inline by
// referencing config:nav:audience-<scope>.
function placing(...audienceScopes: string[]) {
  const shell = defineFeature("shell", (r) => {
    r.nav({ id: "home", label: "Home" });
    const audiences = audienceScopes.map((scope) => `config:nav:audience-${scope}`);
    r.workspace({ id: "main", label: "Main", nav: ["shell:nav:home", ...audiences] });
  });
  return [shell, maskedBilling];
}

const membersByWorkspace = (app: AppSchema) =>
  Object.fromEntries(
    app.workspaces?.map(({ definition, navMembers }) => [definition.id, [...navMembers].sort()]) ??
      [],
  );

describe("buildAppSchema — Settings-Hub wiring", () => {
  test("app WITHOUT workspaces: hub screens/navs appear, app stays in no-filter mode", () => {
    const app = appSchemaOf([maskedBilling]);

    // A workspace-less app must NOT gain workspaces, else the renderer flips into filter mode.
    expect(app.workspaces).toBeUndefined();
    expect(hubsOf(app)).toHaveLength(1);
    // A tenant + a system masked key: two configEdit screens, two audience parents.
    const { screens, navs } = featureOf(app, SETTINGS_HUB_FEATURE);
    expect(idsOf(screens)).toEqual(["billing-system", "billing-tenant"]);
    expect(idsOf(navs)?.sort()).toEqual([
      "audience-system",
      "audience-tenant",
      "billing-system",
      "billing-tenant",
    ]);
  });

  test("merges into an existing `config` feature instead of duplicating it", () => {
    // Stand-in for the config bundled feature, which already owns a screen and nav.
    const configBundled = defineFeature(SETTINGS_HUB_FEATURE, (r) => {
      r.entity(textEntity("config-value", ["value"]));
      r.screen(listScreen("existing", "config-value", ["value"]));
      r.nav({ id: "existing", label: "Existing", screen: "existing" });
    });
    const app = appSchemaOf([configBundled, maskedBilling]);

    expect(hubsOf(app)).toHaveLength(1);
    const { screens, navs } = featureOf(app, SETTINGS_HUB_FEATURE);
    expect(idsOf(screens)).toEqual(expect.arrayContaining(["existing", "billing-tenant"]));
    expect(idsOf(navs)).toEqual(expect.arrayContaining(["existing", "audience-tenant"]));
  });

  test("config keys WITHOUT mask leave the schema hub-free", () => {
    const plain = defineFeature("plain", (r) => {
      r.config({ keys: { secret: createSystemConfig("text", {}) } });
    });
    const app = appSchemaOf([plain]);
    expect(app.workspaces).toBeUndefined();
    // "plain" is not named "config", so no config FeatureSchema is synthesized at all.
    expect(hubsOf(app)).toHaveLength(0);
  });
});

describe("buildAppSchema — Settings-Hub placement", () => {
  const system = ["config:nav:audience-system", "config:nav:billing-system"];
  const tenant = ["config:nav:audience-tenant", "config:nav:billing-tenant"];

  // A placed audience brings its children along and leaves the standalone settings tab.
  test.each<[string[], Record<string, string[]>]>([
    [[], { main: [], [SETTINGS_HUB_WORKSPACE]: [...system, ...tenant].sort() }],
    [["system"], { main: system, [SETTINGS_HUB_WORKSPACE]: tenant }],
    [["system", "tenant"], { main: [...system, ...tenant].sort() }],
  ])("placing the audiences %j", (scopes, { main = [], ...standalone }) => {
    const app = appSchemaOf(placing(...scopes));
    expect(membersByWorkspace(app)).toEqual({ main: [...main, "shell:nav:home"], ...standalone });
    expect(findNonJsonSafePath(app, "app")).toBeNull();
  });

  test("boot validation exempts the generated audience nav QNs but still catches typos", () => {
    const bootingWith = (nav: string) =>
      rawBooting("app", (r) => {
        r.config({ keys: { fee: createSystemConfig("number", { mask: { title: "app.fee" } }) } });
        r.workspace({ id: "w", label: "W", nav: [nav] });
        // mask.title is required, so this raw boot needs its translation.
        r.translations({ keys: { "app.fee": { en: "Fee" } } });
      });
    expect(bootingWith("config:nav:audience-system")).not.toThrow();
    expect(bootingWith("config:nav:audience-systemm")).toThrow(
      /references nav "config:nav:audience-systemm"/,
    );
  });

  // maskedBilling has only system+tenant keys, so audience-user is never generated: the reference
  // still boots but renders invisibly, hence the development warning.
  test.each<[string, string, { authoringWarnings?: boolean }, unknown[]]>([
    [
      "a never-generated audience warns",
      "user",
      { authoringWarnings: true },
      [expect.stringMatching(/config:nav:audience-user.*never generated/)],
    ],
    ["a generated audience does not", "tenant", { authoringWarnings: true }, []],
    ["authoring warnings are off by default", "user", {}, []],
  ])("dangling reference: %s", (_name, scope, options, expected) => {
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    try {
      appSchemaOf(placing(scope), options);
      const messages = consoleCallsFromNamespace(warn, "kumiko").map((call) => String(call[0]));
      expect(messages.filter((message) => message.includes("never generated"))).toEqual(
        expected as string[],
      );
    } finally {
      warn.mockRestore();
    }
  });
});

describe("select config key with optionsQuery: key → client schema → role projection", () => {
  const optionsQuery = "catalog:query:model-options";
  const catalog = defineFeature("catalog", (r) => {
    r.queryHandler(stubQuery("model-options"));
  });
  const aiProvider = (vendorGroup?: string) =>
    defineFeature("ai-provider", (r) => {
      r.config({
        keys: {
          modelVendor: createTenantConfig("text", {
            default: "",
            group: vendorGroup,
            mask: { title: "ai-provider.model-vendor" },
          }),
          model: createTenantConfig("select", {
            mask: { title: "ai-provider.model" },
            optionsQuery,
            optionsQueryPayload: { vendor: { field: "modelVendor" }, modality: "text" },
          }),
        },
      });
    });

  test("the hub field carries options:[], the query and a payload ref to the generated field id", () => {
    const app = appSchemaOf([catalog, aiProvider()]);
    for (const schema of [app, projectAppSchemaForRoles(app, ["TenantAdmin"])]) {
      const { screens } = featureOf(schema, SETTINGS_HUB_FEATURE);
      expect(screenOf(screens, "ai-provider-tenant", "configEdit").fields["model"]).toMatchObject({
        type: "select",
        options: [],
        optionsQuery,
        optionsQueryPayload: { vendor: { field: "model-vendor" }, modality: "text" },
      });
    }
  });

  test("a referenced key on another generated screen throws a clear error", () => {
    expect(() => appSchemaOf([catalog, aiProvider("other-group")])).toThrow(
      /ai-provider:config:model" optionsQueryPayload "vendor" references key "modelVendor", which is not on the same generated settings screen/,
    );
  });
});

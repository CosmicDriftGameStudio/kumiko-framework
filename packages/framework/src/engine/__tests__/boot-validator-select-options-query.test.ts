import { describe, expect, test } from "bun:test";
import type { ConfigKeyDefinition } from "@cosmicdrift/kumiko-types/config";
import { createSystemConfig, createTenantConfig } from "../config-helpers.ts";
import { defineFeature } from "../define-feature.ts";
import { stubQuery, stubWrite, validateBoot } from "./boot-fixtures.ts";

const OPEN_ACCESS = {
  openToAll: { reason: "test handler callable by any signed-in test user" },
} as const;
const QUERY = "catalog:query:model-options";
const GHOST = "catalog:query:ghost";

const catalog = defineFeature("catalog", (r) => {
  r.queryHandler(stubQuery("model-options", { access: OPEN_ACCESS, result: { rows: [] } }));
});
const boot = (shop: ReturnType<typeof defineFeature>) => () => validateBoot([catalog, shop]);

const select = (rest: Record<string, unknown> = {}) => ({ type: "select", options: [], ...rest });
const multi = (rest: Record<string, unknown> = {}) => ({
  type: "multiSelect",
  options: [],
  ...rest,
});

function featureWithConfigKey(key: ConfigKeyDefinition) {
  return defineFeature("shop", (r) => {
    r.config({ keys: { model: key } });
  });
}

describe("validateBoot — select optionsQuery on config keys", () => {
  test("a select key with a registered optionsQuery and payload boots", () => {
    const shop = featureWithConfigKey(
      createTenantConfig("select", {
        optionsQuery: QUERY,
        optionsQueryPayload: { modality: "text", provider: "anthropic" },
      }),
    );
    expect(boot(shop)).not.toThrow();
  });

  test.each<[string, ConfigKeyDefinition, RegExp]>([
    [
      "a dead optionsQuery QN",
      createTenantConfig("select", { optionsQuery: GHOST }),
      /Config key "model" optionsQuery query "catalog:query:ghost" is not a registered query-handler/,
    ],
    [
      "optionsQuery on a non-select key",
      { ...createTenantConfig("text"), optionsQuery: QUERY },
      /only valid on select keys/,
    ],
    [
      "optionsQuery together with non-empty options",
      createTenantConfig("select", { options: ["a"], optionsQuery: QUERY }),
      /both options and optionsQuery/,
    ],
    [
      "an empty optionsQuery string",
      createTenantConfig("select", { optionsQuery: "" }),
      /empty optionsQuery/,
    ],
    [
      "optionsQueryPayload without optionsQuery",
      createTenantConfig("select", { optionsQueryPayload: { provider: "anthropic" } }),
      /optionsQueryPayload without optionsQuery/,
    ],
  ])("%s throws", (_name, key, error) => {
    expect(boot(featureWithConfigKey(key))).toThrow(error);
  });
});

function featureWithActionForm(fields: Record<string, unknown>) {
  return defineFeature("shop", (r) => {
    r.writeHandler(
      stubWrite("restock", { schema: { _type: "stub" } as never, access: OPEN_ACCESS }),
    );
    r.screen({
      id: "restock",
      type: "actionForm",
      handler: "shop:write:restock",
      fields: fields as never,
      layout: { sections: [{ fields: Object.keys(fields) }] } as never,
    });
  });
}

function featureWithConfigEdit(fields: Record<string, unknown>) {
  const perField = <T>(value: (name: string) => T) =>
    Object.fromEntries(Object.keys(fields).map((name) => [name, value(name)]));
  return defineFeature("shop", (r) => {
    r.config({ keys: perField(() => createTenantConfig("text", { default: "" })) });
    r.screen({
      id: "settings",
      type: "configEdit",
      scope: "tenant",
      configKeys: perField((name) => `shop:config:${name}`),
      fields: fields as never,
      layout: { sections: [{ title: "Basics", fields: Object.keys(fields) }] } as never,
    });
  });
}

function featureWithWriteForm(fieldDefs: Record<string, unknown>) {
  return defineFeature("shop", (r) => {
    r.queryHandler(stubQuery("thing", { access: OPEN_ACCESS, result: { rows: [] } }));
    r.writeHandler(stubWrite("save", { schema: { _type: "stub" } as never, access: OPEN_ACCESS }));
    r.screen({
      id: "detail",
      type: "projectionDetail",
      query: "shop:query:thing",
      layout: {
        sections: [
          {
            kind: "writeForm",
            title: "Edit",
            fieldDefs: fieldDefs as never,
            fields: Object.keys(fieldDefs),
            handler: "shop:write:save",
          },
        ],
      },
    });
  });
}

describe.each([
  ["actionForm", featureWithActionForm],
  ["configEdit", featureWithConfigEdit],
] as const)("validateBoot — select optionsQuery on %s fields", (_screenType, build) => {
  test("empty options with a registered optionsQuery boots", () => {
    const model = select({ optionsQuery: QUERY, optionsQueryPayload: { a: 1 } });
    expect(boot(build({ model }))).not.toThrow();
  });

  test.each<[string, Record<string, unknown>, RegExp]>([
    [
      "a dead optionsQuery QN",
      select({ optionsQuery: GHOST }),
      /select field "model" optionsQuery query "catalog:query:ghost" is not a registered query-handler/,
    ],
    [
      "non-empty options together with optionsQuery",
      select({ options: ["a"], optionsQuery: QUERY }),
      /both options and optionsQuery/,
    ],
    ["an empty optionsQuery string", select({ optionsQuery: "" }), /empty optionsQuery/],
    [
      "optionsQueryPayload without optionsQuery",
      select({ options: ["a"], optionsQueryPayload: { a: 1 } }),
      /optionsQueryPayload without optionsQuery/,
    ],
  ])("%s throws", (_name, model, error) => {
    expect(boot(build({ model }))).toThrow(error);
  });
});

describe("validateBoot — select optionsQuery on entity fields", () => {
  const itemWith = (fields: Record<string, unknown>) =>
    defineFeature("shop", (r) => {
      r.entity({ name: "item", fields: fields as never });
    });

  test.each<[string, Record<string, unknown>, RegExp]>([
    [
      "a top-level select field",
      { model: select({ optionsQuery: QUERY }) },
      /Entity select field "item.model" declares optionsQuery.*not be validated against the query result/,
    ],
    [
      "an embedded select sub-field",
      { meta: { type: "embedded", schema: { model: select({ optionsQuery: QUERY }) } } },
      /Entity select field "item.meta.model" declares optionsQuery/,
    ],
    [
      "a top-level multiSelect field",
      { scopes: multi({ options: ["a"], optionsQuery: QUERY }) },
      /Entity multiSelect field "item.scopes" declares optionsQuery/,
    ],
  ])("%s with optionsQuery throws", (_name, fields, error) => {
    expect(boot(itemWith(fields))).toThrow(error);
  });
});

describe("validateBoot — multiSelect optionsQuery on form fields", () => {
  const kind = { type: "select", options: ["staff", "owner"] };
  const scopedByKind = (field: string) =>
    multi({ optionsQuery: QUERY, optionsQueryPayload: { kind: { field } } });

  test.each<[string, Record<string, unknown>]>([
    ["a registered optionsQuery with empty options", { scopes: multi({ optionsQuery: QUERY }) }],
    ["a { field } naming a sibling field", { kind, scopes: scopedByKind("kind") }],
  ])("%s boots", (_name, fields) => {
    expect(boot(featureWithActionForm(fields))).not.toThrow();
  });

  test.each<[string, Record<string, unknown>, RegExp]>([
    [
      "a dead optionsQuery QN",
      { scopes: multi({ optionsQuery: GHOST }) },
      /multiSelect field "scopes" optionsQuery query "catalog:query:ghost" is not a registered query-handler/,
    ],
    ["an empty optionsQuery string", { scopes: multi({ optionsQuery: "" }) }, /empty optionsQuery/],
    [
      "non-empty options together with optionsQuery",
      { scopes: multi({ options: ["a"], optionsQuery: QUERY }) },
      /both options and optionsQuery/,
    ],
    [
      "optionsQuery together with optionsAvailabilityQuery",
      { scopes: multi({ optionsQuery: QUERY, optionsAvailabilityQuery: QUERY }) },
      /declares both optionsQuery and optionsAvailabilityQuery/,
    ],
    [
      "optionsQueryPayload without optionsQuery",
      { scopes: multi({ options: ["a"], optionsQueryPayload: { a: 1 } }) },
      /optionsQueryPayload without optionsQuery/,
    ],
    [
      "a { field } naming an unknown field",
      { kind, scopes: scopedByKind("ghost") },
      /references unknown field "ghost"/,
    ],
  ])("%s throws", (_name, fields, error) => {
    expect(boot(featureWithActionForm(fields))).toThrow(error);
  });
});

describe.each([
  ["actionForm", featureWithActionForm],
  ["configEdit", featureWithConfigEdit],
  ["writeForm", featureWithWriteForm],
] as const)("validateBoot — optionsQueryPayload { field } on %s fields", (_screenType, build) => {
  const withRef = (field: string) =>
    build({
      provider: { type: "text" },
      model: select({ optionsQuery: QUERY, optionsQueryPayload: { provider: { field } } }),
    });

  test("a { field } naming a sibling field boots", () => {
    expect(boot(withRef("provider"))).not.toThrow();
  });

  test("a { field } naming an unknown field throws", () => {
    expect(boot(withRef("ghost"))).toThrow(/references unknown field "ghost"/);
  });

  test("a { field } naming the field itself throws", () => {
    expect(boot(withRef("model"))).toThrow(/references itself/);
  });
});

describe("validateBoot — writeForm select fields share the form field option rules", () => {
  test.each<[string, Record<string, unknown>, RegExp]>([
    [
      "non-empty options together with optionsQuery",
      select({ options: ["a"], optionsQuery: QUERY }),
      /both options and optionsQuery/,
    ],
    [
      "optionsQuery together with optionsAvailabilityQuery",
      select({ optionsQuery: QUERY, optionsAvailabilityQuery: QUERY }),
      /declares both optionsQuery and optionsAvailabilityQuery/,
    ],
  ])("%s throws", (_name, model, error) => {
    expect(boot(featureWithWriteForm({ model }))).toThrow(error);
  });
});

describe("validateBoot — optionsQueryPayload { field } on config keys", () => {
  const featureWithKeys = (field: string) =>
    defineFeature("shop", (r) => {
      r.config({
        keys: {
          provider: createTenantConfig("text", { default: "" }),
          model: createTenantConfig("select", {
            optionsQuery: QUERY,
            optionsQueryPayload: { provider: { field } },
          }),
        },
      });
    });

  test("a { field } naming another key of the feature boots", () => {
    expect(boot(featureWithKeys("provider"))).not.toThrow();
  });

  test("a { field } naming an unknown key throws", () => {
    expect(boot(featureWithKeys("ghost"))).toThrow(/references unknown config key "ghost"/);
  });

  test("a { field } naming the key itself throws", () => {
    expect(boot(featureWithKeys("model"))).toThrow(/references itself/);
  });
});

describe.each([
  ["actionForm", featureWithActionForm],
  ["writeForm", featureWithWriteForm],
] as const)("validateBoot — writeOnly on %s fieldDefs", (_screenType, build) => {
  test("a writeOnly field in the form fieldDefs throws", () => {
    const shop = build({ apiKey: { type: "text", writeOnly: true } });
    expect(boot(shop)).toThrow(/field "apiKey" declares writeOnly/);
  });
});

describe("validateBoot — writeOnly on configEdit fields follows the key's encryption", () => {
  const withSecretKey = (key: ConfigKeyDefinition, scope: "tenant" | "system" = "tenant") => {
    const shop = defineFeature("shop", (r) => {
      r.config({ keys: { token: key } });
      r.screen({
        id: "settings",
        type: "configEdit",
        scope,
        configKeys: { token: "shop:config:token" },
        fields: { token: { type: "text", writeOnly: true } } as never,
        layout: { sections: [{ title: "Basics", fields: ["token"] }] } as never,
      });
    });
    return () => validateBoot([shop]);
  };

  test("a writeOnly field on an encrypted key boots", () => {
    expect(withSecretKey(createTenantConfig("text", { encrypted: true }))).not.toThrow();
  });

  test("a writeOnly field on a secrets-backed key boots", () => {
    const key = createSystemConfig("text", { backing: "secrets" });
    expect(withSecretKey(key, "system")).not.toThrow();
  });

  test("a writeOnly field on a plain key throws", () => {
    expect(withSecretKey(createTenantConfig("text", { default: "" }))).toThrow(
      /field "token" declares writeOnly but config key "shop:config:token" is not encrypted at rest/,
    );
  });
});

describe("validateBoot — select optionsAvailabilityQuery on entity fields", () => {
  const planEntity = (optionsAvailabilityQuery: string) =>
    defineFeature("shop", (r) => {
      r.entity({
        name: "item",
        fields: {
          plan: { type: "select", options: ["free", "pro"], optionsAvailabilityQuery },
        },
      });
    });

  test("a registered availability query boots next to static options", () => {
    expect(boot(planEntity(QUERY))).not.toThrow();
  });

  test("a dead availability QN throws", () => {
    expect(boot(planEntity(GHOST))).toThrow(
      /Select field "plan" on entity "item" declares optionsAvailabilityQuery "catalog:query:ghost" which is not a registered query-handler/,
    );
  });
});

describe("validateBoot — multiSelect optionsAvailabilityQuery", () => {
  const roles = (optionsAvailabilityQuery: string) =>
    ({ type: "multiSelect", options: ["a", "b"], optionsAvailabilityQuery }) as const;
  const roleEntity = (query: string) =>
    defineFeature("shop", (r) => {
      r.entity({ name: "item", fields: { roles: roles(query) } });
    });
  const roleForm = (query: string) =>
    defineFeature("shop", (r) => {
      r.writeHandler(stubWrite("set-roles", { access: OPEN_ACCESS }));
      r.screen({
        id: "roles-form",
        type: "actionForm",
        handler: "shop:write:set-roles",
        fields: { roles: roles(query) },
        layout: { sections: [{ fields: ["roles"] }] },
      });
    });

  test("a registered availability query boots on entity and form fields", () => {
    expect(boot(roleEntity(QUERY))).not.toThrow();
    expect(boot(roleForm(QUERY))).not.toThrow();
  });

  test("a dead availability QN throws on entity and form fields", () => {
    expect(boot(roleEntity(GHOST))).toThrow(
      /MultiSelect field "roles" on entity "item" declares optionsAvailabilityQuery "catalog:query:ghost" which is not a registered query-handler/,
    );
    expect(boot(roleForm(GHOST))).toThrow(
      /multiSelect field "roles" optionsAvailabilityQuery.*catalog:query:ghost/,
    );
  });

  test("an empty availability QN throws on entity and form fields", () => {
    expect(boot(roleEntity(""))).toThrow(/optionsAvailabilityQuery ""/);
    expect(boot(roleForm(""))).toThrow(
      /multiSelect field "roles" has an empty optionsAvailabilityQuery/,
    );
  });
});

const stateEntity = (rest: Record<string, unknown>) =>
  defineFeature("shop", (r) => {
    r.entity({
      name: "item",
      fields: { state: { type: "select", options: ["open", "closed"], ...rest } } as never,
    });
  });

describe("validateBoot — select optionTones", () => {
  test("an unknown tone on an entity select field throws, a known one boots", () => {
    const withTone = (tone: string) =>
      stateEntity({ options: ["open"], optionTones: { open: tone } });
    expect(() => validateBoot([withTone("ok")])).not.toThrow();
    expect(() => validateBoot([withTone("error")])).toThrow(
      /Entity select field "item.state" optionTones\["open"\] is "error"/,
    );
  });
});

describe("validateBoot — select optionDescriptions", () => {
  const withDescriptions = (optionDescriptions: Record<string, string>) =>
    stateEntity({ optionDescriptions });

  test("descriptions keyed by options boot", () => {
    expect(() => validateBoot([withDescriptions({ open: "shop:state:open" })])).not.toThrow();
  });

  test("select/option-description-not-an-option: a key outside options throws", () => {
    expect(() => validateBoot([withDescriptions({ ghost: "shop:state:ghost" })])).toThrow(
      /optionDescriptions has the key "ghost"/,
    );
  });
});

describe.each([
  ["actionForm", featureWithActionForm],
  ["configEdit", featureWithConfigEdit],
] as const)("validateBoot — select optionDescriptions on %s fields", (_screenType, build) => {
  const withDescriptions = (optionDescriptions: Record<string, string>) =>
    build({ state: { type: "select", options: ["open", "closed"], optionDescriptions } });

  test("descriptions keyed by options boot", () => {
    expect(() => validateBoot([withDescriptions({ open: "shop:state:open" })])).not.toThrow();
  });

  test("select/option-description-not-an-option: a key outside options throws", () => {
    expect(() => validateBoot([withDescriptions({ ghost: "shop:state:ghost" })])).toThrow(
      /select field "state" optionDescriptions has the key "ghost"/,
    );
  });
});

describe("validateBoot — select optionIcons", () => {
  const withIcons = (optionIcons: Record<string, string>) => stateEntity({ optionIcons });

  test("registered icons on options boot", () => {
    expect(() => validateBoot([withIcons({ open: "dashboard" })])).not.toThrow();
  });

  test.each<[string, Record<string, string>, RegExp]>([
    [
      "option-icon-invalid: an unknown icon key",
      { open: "no-such-icon" },
      /optionIcons\["open"\] is "no-such-icon"/,
    ],
    [
      "option-icon-not-an-option: a key outside options",
      { ghost: "dashboard" },
      /optionIcons has the key "ghost"/,
    ],
  ])("select/%s throws", (_name, icons, error) => {
    expect(() => validateBoot([withIcons(icons)])).toThrow(error);
  });
});

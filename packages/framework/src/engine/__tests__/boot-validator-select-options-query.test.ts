import { describe, expect, test } from "bun:test";
import type { ConfigKeyDefinition } from "@cosmicdrift/kumiko-types/config";
import type { FeatureRegistrar } from "@cosmicdrift/kumiko-types/feature-registrar";
import { createSystemConfig, createTenantConfig } from "../config-helpers.ts";
import { defineFeature } from "../define-feature.ts";
import { projectionDetail, stubQuery, stubWrite, validateBoot } from "./boot-fixtures.ts";

type Fields = Record<string, unknown>;

const QUERY = "catalog:query:model-options";
const GHOST = "catalog:query:ghost";
const NOT_REGISTERED = '"catalog:query:ghost" is not a registered query-handler';

const catalog = defineFeature("catalog", (r) => {
  r.queryHandler(stubQuery("model-options", { result: { rows: [] } }));
});
const shop = (setup: (r: FeatureRegistrar) => void) => () =>
  validateBoot([catalog, defineFeature("shop", setup)]);

const select = (rest: Fields = {}) => ({ type: "select", options: [], ...rest });
const multi = (rest: Fields = {}) => ({ type: "multiSelect", options: [], ...rest });
const state = (rest: Fields) => select({ options: ["open", "closed"], ...rest });
const payloadFrom = (field: string) => ({
  optionsQuery: QUERY,
  optionsQueryPayload: { kind: { field } },
});

const entity = (fields: Fields) => shop((r) => r.entity({ name: "item", fields: fields as never }));
const config = (keys: Record<string, ConfigKeyDefinition>) => shop((r) => r.config({ keys }));

const actionForm = (fields: Fields) =>
  shop((r) => {
    r.writeHandler(stubWrite("save"));
    r.screen({
      id: "restock",
      type: "actionForm",
      handler: "shop:write:save",
      fields: fields as never,
      layout: { sections: [{ fields: Object.keys(fields) }] },
    });
  });

const configEdit = (
  fields: Fields,
  key: ConfigKeyDefinition = createTenantConfig("text", { default: "" }),
) =>
  shop((r) => {
    const names = Object.keys(fields);
    r.config({ keys: Object.fromEntries(names.map((name) => [name, key])) });
    r.screen({
      id: "settings",
      type: "configEdit",
      scope: key.scope === "system" ? "system" : "tenant",
      configKeys: Object.fromEntries(names.map((name) => [name, `shop:config:${name}`])),
      fields: fields as never,
      layout: { sections: [{ title: "Basics", fields: names }] },
    });
  });

const writeForm = (fields: Fields) =>
  shop((r) => {
    r.queryHandler(stubQuery("thing", { result: { rows: [] } }));
    r.writeHandler(stubWrite("save"));
    const section = {
      kind: "writeForm",
      title: "Edit",
      fieldDefs: fields as never,
      fields: Object.keys(fields),
      handler: "shop:write:save",
    } as const;
    r.screen(
      projectionDetail("detail", "shop:query:thing", [], { layout: { sections: [section] } }),
    );
  });

describe.each([
  ["actionForm", actionForm],
  ["configEdit", configEdit],
  ["writeForm", writeForm],
] as const)("validateBoot — select options on %s fields", (_screenType, form) => {
  const kind = { type: "text" };

  test.each<[string, Fields]>([
    ["optionsQuery with payload", { optionsQuery: QUERY, optionsQueryPayload: { a: 1 } }],
    ["a payload { field } naming a sibling field", payloadFrom("kind")],
  ])("%s boots", (_name, options) => {
    expect(form({ kind, model: select(options) })).not.toThrow();
    expect(form({ kind, scopes: multi(options) })).not.toThrow();
  });

  test.each<[string, Fields]>([
    ["both options and optionsQuery", { options: ["a"], optionsQuery: QUERY }],
    ["empty optionsQuery", { optionsQuery: "" }],
    ["optionsQueryPayload without optionsQuery", { options: ["a"], optionsQueryPayload: { a: 1 } }],
    [
      "declares both optionsQuery and optionsAvailabilityQuery",
      { optionsQuery: QUERY, optionsAvailabilityQuery: QUERY },
    ],
    ['references unknown field "ghost"', payloadFrom("ghost")],
    ["references itself", payloadFrom("model")],
  ])("rejects %j: %j", (message, options) => {
    expect(form({ kind, model: select(options) })).toThrow(message);
    expect(form({ kind, model: multi(options) })).toThrow(message);
  });

  test("optionDescriptions are keyed by options", () => {
    const described = (key: string) => state({ optionDescriptions: { [key]: "shop:state:open" } });
    expect(form({ state: described("open") })).not.toThrow();
    expect(form({ state: described("ghost") })).toThrow(
      /select field "state" optionDescriptions has the key "ghost"/,
    );
  });

  test("conditionalOptions are rejected", () => {
    const conditionalOptions = [{ options: ["b"], when: { field: "other", eq: "x" } }];
    expect(form({ pick: select({ options: ["a", "b"], conditionalOptions }) })).toThrow(
      /only supported on entity select fields/,
    );
  });
});

describe.each([
  ["actionForm", actionForm],
  ["configEdit", configEdit],
] as const)("validateBoot — option queries of %s fields are registered", (_screenType, form) => {
  test("optionsQuery", () => {
    const dead = { optionsQuery: GHOST };
    expect(form({ model: select(dead) })).toThrow(
      `select field "model" optionsQuery query ${NOT_REGISTERED}`,
    );
    expect(form({ model: multi(dead) })).toThrow(
      `multiSelect field "model" optionsQuery query ${NOT_REGISTERED}`,
    );
  });

  test("optionsAvailabilityQuery", () => {
    const roles = (query: string) => multi({ options: ["a"], optionsAvailabilityQuery: query });
    expect(form({ roles: roles(QUERY) })).not.toThrow();
    expect(form({ roles: roles(GHOST) })).toThrow(
      /multiSelect field "roles" optionsAvailabilityQuery.*catalog:query:ghost/,
    );
    expect(form({ roles: roles("") })).toThrow(
      /multiSelect field "roles" has an empty optionsAvailabilityQuery/,
    );
  });
});

describe("validateBoot — writeOnly form fields", () => {
  const token = { type: "text", writeOnly: true };

  test.each([
    ["actionForm", actionForm],
    ["writeForm", writeForm],
  ] as const)("a writeOnly field in %s fieldDefs throws", (_screenType, form) => {
    expect(form({ token })).toThrow(/field "token" declares writeOnly/);
  });

  test("writeOnly on a configEdit field follows the key's encryption", () => {
    const encrypted = createTenantConfig("text", { encrypted: true });
    const secret = createSystemConfig("text", { backing: "secrets" });
    expect(configEdit({ token }, encrypted)).not.toThrow();
    expect(configEdit({ token }, secret)).not.toThrow();
    expect(configEdit({ token })).toThrow(
      /field "token" declares writeOnly but config key "shop:config:token" is not encrypted at rest/,
    );
  });
});

describe("validateBoot — select options on config keys", () => {
  const model = (options: Fields) =>
    config({
      kind: createTenantConfig("text", { default: "" }),
      model: createTenantConfig("select", options),
    });

  test.each<[Fields]>([
    [{ optionsQuery: QUERY, optionsQueryPayload: { modality: "text", provider: "anthropic" } }],
    [payloadFrom("kind")],
  ])("%j boots", (options) => {
    expect(model(options)).not.toThrow();
  });

  test.each<[string, Fields]>([
    [`Config key "model" optionsQuery query ${NOT_REGISTERED}`, { optionsQuery: GHOST }],
    ["both options and optionsQuery", { options: ["a"], optionsQuery: QUERY }],
    ["empty optionsQuery", { optionsQuery: "" }],
    ["optionsQueryPayload without optionsQuery", { optionsQueryPayload: { provider: "a" } }],
    ['references unknown config key "ghost"', payloadFrom("ghost")],
    ["references itself", payloadFrom("model")],
  ])("rejects %j: %j", (message, options) => {
    expect(model(options)).toThrow(message);
  });

  test("optionsQuery is only valid on select keys, conditionalOptions on none", () => {
    const text = { ...createTenantConfig("text"), optionsQuery: QUERY };
    expect(config({ model: text })).toThrow(/only valid on select keys/);
    const conditionalOptions = [{ options: ["b"], when: { field: "other", eq: "x" } }];
    const pick = { ...createTenantConfig("select", { options: ["a", "b"] }), conditionalOptions };
    expect(config({ pick: pick as never })).toThrow(/only supported on entity select fields/);
  });
});

describe("validateBoot — select options on entity fields", () => {
  const embedded = (schema: Fields) => ({ type: "embedded", schema });

  test.each<[RegExp, Fields]>([
    [
      /Entity select field "item.model" declares optionsQuery.*not be validated against the query result/,
      { model: select({ optionsQuery: QUERY }) },
    ],
    [
      /Entity select field "item.meta.model" declares optionsQuery/,
      { meta: embedded({ model: select({ optionsQuery: QUERY }) }) },
    ],
    [
      /Entity multiSelect field "item.scopes" declares optionsQuery/,
      { scopes: multi({ options: ["a"], optionsQuery: QUERY }) },
    ],
    [
      /Select field "plan" on entity "item" declares optionsAvailabilityQuery "catalog:query:ghost" which is not a registered query-handler/,
      { plan: state({ optionsAvailabilityQuery: GHOST }) },
    ],
    [
      /MultiSelect field "roles" on entity "item" declares optionsAvailabilityQuery "catalog:query:ghost" which is not a registered query-handler/,
      { roles: multi({ options: ["a"], optionsAvailabilityQuery: GHOST }) },
    ],
    [
      /optionsAvailabilityQuery ""/,
      { roles: multi({ options: ["a"], optionsAvailabilityQuery: "" }) },
    ],
    [
      /Entity select field "item.state" optionTones\["open"\] is "error"/,
      { state: state({ optionTones: { open: "error" } }) },
    ],
    [
      /optionDescriptions has the key "ghost"/,
      { state: state({ optionDescriptions: { ghost: "shop:state:ghost" } }) },
    ],
    [
      /optionIcons\["open"\] is "no-such-icon"/,
      { state: state({ optionIcons: { open: "no-such-icon" } }) },
    ],
    [/optionIcons has the key "ghost"/, { state: state({ optionIcons: { ghost: "dashboard" } }) }],
    [/radioVariant "card" without display: "radio"/, { state: state({ radioVariant: "card" }) }],
    [
      /radioVariant "card" without display: "radio"/,
      { state: state({ display: "dropdown", radioVariant: "card" }) },
    ],
  ])("%p: rejects %j", (message, fields) => {
    expect(entity(fields)).toThrow(message);
  });

  test.each<[Fields]>([
    [state({ optionsAvailabilityQuery: QUERY })],
    [multi({ options: ["a"], optionsAvailabilityQuery: QUERY })],
    [state({ optionTones: { open: "ok" } })],
    [state({ optionDescriptions: { open: "shop:state:open" } })],
    [state({ optionIcons: { open: "dashboard" } })],
    [state({ display: "radio", radioVariant: "card" })],
  ])("%j boots", (field) => {
    expect(entity({ field })).not.toThrow();
  });
});

describe("validateBoot — select conditionalOptions on entity fields", () => {
  const heartbeat = { field: "kind", eq: "heartbeat" };
  const monitor = (interval: Fields) =>
    entity({
      kind: select({ options: ["http", "heartbeat"] }),
      interval: select({ options: ["60", "300", "3600"], default: "300", ...interval }),
    });
  const rule = (options: readonly string[], when: Fields = heartbeat) => ({ options, when });
  const monitorWith = (...conditionalOptions: Fields[]) => monitor({ conditionalOptions });

  test("a valid rule boots", () => {
    expect(monitorWith(rule(["3600"]))).not.toThrow();
  });

  const unknownValue =
    /conditionalOptions\[0\]\.when value "hearbeat" which is not an option of "kind"/;
  test.each<[RegExp, Fields[]]>([
    [unknownValue, [rule(["3600"], { field: "kind", eq: "hearbeat" })]],
    [unknownValue, [rule(["3600"], { field: "kind", ne: "hearbeat" })]],
    [unknownValue, [rule(["3600"], { field: "kind", in: ["http", "hearbeat"] })]],
    [unknownValue, [rule(["3600"], { field: "kind", notIn: ["hearbeat"] })]],
    [/empty conditionalOptions\[0\]\.options/, [rule([])]],
    [/"999" in conditionalOptions\[0\] which is not in options/, [rule(["999"])]],
    [
      /"3600" in conditionalOptions\[0\] and conditionalOptions\[1\]/,
      [rule(["3600"]), rule(["3600"], { field: "kind", ne: "http" })],
    ],
    [/when\.field "ghost" which is not a field/, [rule(["3600"], { field: "ghost", eq: "x" })]],
    [/\.when on its own field/, [rule(["3600"], { field: "interval", eq: "60" })]],
    [/default "300" inside conditionalOptions\[0\]/, [rule(["300"])]],
  ])("%p: rejects %j", (message, rules) => {
    expect(monitorWith(...rules)).toThrow(message);
  });

  test("combined with optionsQuery throws", () => {
    const conditionalOptions = [rule(["3600"])];
    expect(
      monitor({ options: [], default: undefined, optionsQuery: QUERY, conditionalOptions }),
    ).toThrow(/combines conditionalOptions with optionsQuery/);
  });
});

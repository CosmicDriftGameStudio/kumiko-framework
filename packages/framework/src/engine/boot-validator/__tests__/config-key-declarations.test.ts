import { describe, expect, test } from "bun:test";
import { validateBoot } from "../../__tests__/boot-fixtures.ts";
import { createSystemConfig, createTenantConfig } from "../../config-helpers.ts";
import { defineFeature } from "../../define-feature.ts";

type ConfigKeys = Parameters<
  Parameters<Parameters<typeof defineFeature>[1]>[0]["config"]
>[0]["keys"];

const withKeys = (featureName: string, keys: ConfigKeys) => [
  defineFeature(featureName, (r) => {
    r.config({ keys });
  }),
];

// Hand-rolled definitions: the type guard rejects these, the boot validator catches the bypass.
const rawTextKey = (extra: Record<string, unknown>) =>
  ({
    type: "text",
    allowPlaintext: "test fixture value, not personal data",
    scope: "tenant",
    access: { read: ["all"], write: ["all"] },
    ...extra,
  }) as never;

test("throws when readsConfig references non-existent key", () => {
  const features = [
    defineFeature("invoicing", (r) => {
      r.readsConfig({ keys: ["payments.gateway"] });
    }),
  ];
  expect(() => validateBoot(features)).toThrow(
    /invoicing.*reads config "payments.gateway".*no feature defines/i,
  );
});

test("passes when readsConfig references existing key", () => {
  const features = [
    defineFeature("payments", (r) => {
      r.config({
        keys: {
          gateway: {
            type: "text",
            allowPlaintext: "test fixture value, not personal data",
            scope: "tenant",
            access: { read: ["all"], write: ["Admin"] },
          },
        },
      });
    }),
    defineFeature("invoicing", (r) => {
      r.requires({ features: ["payments"] });
      r.readsConfig({ keys: ["payments.gateway"] });
    }),
  ];
  expect(() => validateBoot(features)).not.toThrow();
});

describe("config key bounds, currency, computed", () => {
  test.each<[string, ConfigKeys[string]]>([
    [
      "number key with consistent bounds + default",
      createTenantConfig("number", { default: 10, bounds: { min: 1, max: 100 } }),
    ],
    ["partial bounds (only min)", createTenantConfig("number", { default: 5, bounds: { min: 1 } })],
    ["bounds without default", createTenantConfig("number", { bounds: { min: 1, max: 100 } })],
    [
      "currency on a number key",
      createTenantConfig("number", { currency: { kind: "literal", code: "EUR" } }),
    ],
    [
      "computed without encrypted",
      createTenantConfig("number", { default: 10, computed: async () => 100 }),
    ],
  ])("accepts %s", (_name, key) => {
    expect(() => validateBoot(withKeys("files", { sample: key }))).not.toThrow();
  });

  test.each<[string, ConfigKeys[string], RegExp]>([
    [
      "min > max",
      createTenantConfig("number", { bounds: { min: 100, max: 10 } }),
      /bounds\.min.*>.*bounds\.max/i,
    ],
    [
      "default below min",
      createTenantConfig("number", { default: 0, bounds: { min: 1, max: 100 } }),
      /default.*below bounds\.min/i,
    ],
    [
      "default above max",
      createSystemConfig("number", { default: 200, bounds: { max: 100 } }),
      /default.*above bounds\.max/i,
    ],
    [
      "bounds on a non-number key",
      rawTextKey({ bounds: { min: 1 } }),
      /bounds.*only valid for type="number"/i,
    ],
    [
      "currency on a non-number key",
      rawTextKey({ currency: { kind: "literal", code: "EUR" } }),
      /currency.*only valid for type="number"/i,
    ],
    [
      "encrypted + computed combination",
      rawTextKey({ encrypted: true, computed: async () => "x" }),
      /encrypted.*computed.*mutually exclusive/i,
    ],
  ])("rejects %s", (_name, key, error) => {
    expect(() => validateBoot(withKeys("files", { sample: key }))).toThrow(error);
  });
});

describe("config key backing × scope", () => {
  test("rejects backing:secrets on a non-system scope (secrets do not cascade)", () => {
    const apiKey = createTenantConfig("text", { backing: "secrets" });
    expect(() => validateBoot(withKeys("billing", { apiKey }))).toThrow(
      /backing="secrets".*requires scope="system"/i,
    );
  });

  test.each<[string, ConfigKeys[string]]>([
    ["system-scoped backing:secrets", createSystemConfig("text", { backing: "secrets" })],
    ["a config key without secrets backing", createSystemConfig("text")],
  ])("allows %s", (_name, apiKey) => {
    expect(() => validateBoot(withKeys("billing", { apiKey }))).not.toThrow();
  });
});

import { expect, test } from "bun:test";
import type { FeatureRegistrar } from "@cosmicdrift/kumiko-types/feature-registrar";
import { booting, validateBoot } from "../../__tests__/boot-fixtures.ts";
import { createSystemConfig, createTenantConfig, createUserConfig } from "../../config-helpers.ts";
import { defineFeature } from "../../define-feature.ts";

type ConfigKeys = Parameters<FeatureRegistrar["config"]>[0]["keys"];
type ConfigKey = ConfigKeys[string];

const declaring = (sample: ConfigKey) => booting("files", (r) => r.config({ keys: { sample } }));

const plaintextKey = {
  type: "text",
  allowPlaintext: "test fixture value, not personal data",
  scope: "tenant",
  access: { read: ["all"], write: ["Admin"] },
} as const;

// Hand-rolled definitions: the type guard rejects these, the boot validator catches the bypass.
const rawTextKey = (extra: Record<string, unknown>) => ({ ...plaintextKey, ...extra }) as never;

test("readsConfig must name a key that a feature defines", () => {
  const payments = defineFeature("payments", (r) => {
    r.config({ keys: { gateway: plaintextKey } });
  });
  const invoicing = defineFeature("invoicing", (r) => {
    r.requires({ features: ["payments"] });
    r.readsConfig({ keys: ["payments.gateway"] });
  });
  expect(() => validateBoot([payments, invoicing])).not.toThrow();

  expect(booting("invoicing", (r) => r.readsConfig({ keys: ["payments.gateway"] }))).toThrow(
    /invoicing.*reads config "payments.gateway".*no feature defines/i,
  );
});

const minAndMax = { bounds: { min: 1, max: 100 } };
const euro = { kind: "literal", code: "EUR" } as const;
const computedText = async () => "x";

test.each<[string, ConfigKey]>([
  ["consistent bounds and default", createTenantConfig("number", { default: 10, ...minAndMax })],
  ["only a lower bound", createTenantConfig("number", { default: 5, bounds: { min: 1 } })],
  ["bounds without a default", createTenantConfig("number", minAndMax)],
  ["currency on a number key", createTenantConfig("number", { currency: euro })],
  ["computed number", createTenantConfig("number", { default: 10, computed: async () => 100 })],
  ["computed text without encryption", rawTextKey({ computed: computedText })],
  ["secrets backing on system scope", createSystemConfig("text", { backing: "secrets" })],
  ["no secrets backing", createSystemConfig("text")],
  ["piiEncrypted on tenant scope", createTenantConfig("text", { piiEncrypted: true })],
  ["piiEncrypted on user scope", createUserConfig("text", { piiEncrypted: true })],
])("accepts a config key with %s", (_name, key) => {
  expect(declaring(key)).not.toThrow();
});

test.each<[string, ConfigKey, RegExp]>([
  [
    "min above max",
    createTenantConfig("number", { bounds: { min: 100, max: 10 } }),
    /bounds\.min.*>.*bounds\.max/i,
  ],
  [
    "a default below min",
    createTenantConfig("number", { default: 0, ...minAndMax }),
    /default.*below bounds\.min/i,
  ],
  [
    "a default above max",
    createSystemConfig("number", { default: 200, bounds: { max: 100 } }),
    /default.*above bounds\.max/i,
  ],
  [
    "bounds on a text key",
    rawTextKey({ bounds: { min: 1 } }),
    /bounds.*only valid for type="number"/i,
  ],
  [
    "currency on a text key",
    rawTextKey({ currency: euro }),
    /currency.*only valid for type="number"/i,
  ],
  [
    "encrypted and computed",
    rawTextKey({ encrypted: true, computed: computedText }),
    /encrypted.*computed.*mutually exclusive/i,
  ],
  [
    "secrets backing and computed: the backing encrypts at rest without the encrypted flag",
    createSystemConfig("text", { backing: "secrets", computed: computedText }),
    /mutually exclusive/,
  ],
  [
    "secrets backing on tenant scope: secrets do not cascade",
    createTenantConfig("text", { backing: "secrets" }),
    /backing="secrets".*requires scope="system"/i,
  ],
  [
    "piiEncrypted on a number key",
    { ...createTenantConfig("number"), piiEncrypted: true },
    /piiEncrypted.*only applies to text keys/,
  ],
  [
    "piiEncrypted on system scope",
    createSystemConfig("text", { piiEncrypted: true }),
    /piiEncrypted.*scope="system"/,
  ],
  [
    "piiEncrypted and encrypted",
    createTenantConfig("text", { piiEncrypted: true, encrypted: true }),
    /piiEncrypted=true and encrypted/,
  ],
  [
    "piiEncrypted and secrets backing",
    { ...createTenantConfig("text", { piiEncrypted: true }), backing: "secrets" },
    /piiEncrypted=true and encrypted/,
  ],
])("rejects a config key with %s", (_name, key, message) => {
  expect(declaring(key)).toThrow(message);
});

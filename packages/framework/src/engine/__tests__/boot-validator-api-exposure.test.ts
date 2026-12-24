import { describe, expect, spyOn, test } from "bun:test";
import type { FeatureRegistrar } from "@cosmicdrift/kumiko-types/feature-registrar";
import * as z from "zod";
import { ROLES } from "../../auth/index.ts";
import { validateBoot } from "../boot-validator.ts";
import { defineFeature } from "../define-feature.ts";
import {
  createEntity,
  createLongTextField,
  createTextField,
  createTimestampField,
  EXT_USER_DATA,
} from "../index.ts";
import { stubQuery } from "./boot-fixtures.ts";

const API = "compliance.forTenant";
const PROVIDER = "compliance-profiles";

const exposing = (name: string, api = API) => defineFeature(name, (r) => r.exposesApi(api));
const consuming = (
  api: string,
  relation?: "requires" | "optionalRequires",
  provider: string = PROVIDER,
) =>
  defineFeature("user-data-rights", (r) => {
    if (relation) r[relation]({ features: [provider] });
    r.usesApi(api);
  });
const boot = (...features: Parameters<typeof validateBoot>[0]) => validateBoot(features);

describe("validateBoot — r.exposesApi / r.usesApi", () => {
  test.each(["requires", "optionalRequires"] as const)("a used API boots with r.%s", (relation) => {
    expect(() => boot(exposing(PROVIDER), consuming(API, relation))).not.toThrow();
  });

  test("a feature without any API boots", () => {
    const plain = defineFeature("plain", (r) => r.requires({ features: [] }));
    expect(() => boot(plain)).not.toThrow();
  });

  test.each([
    [
      /r\.usesApi\("compliance\.forTenant"\) but no feature exposes that API/,
      "no provider",
      [consuming(API)],
    ],
    [
      /Known exposed APIs: compliance\.forTenant/,
      "a typo in the name",
      [exposing(PROVIDER), consuming("compliance.fortenant", "requires")],
    ],
    [
      /not in requires\/optionalRequires\. Add r\.requires\(\{ features: \["compliance-profiles"\] \}\)/,
      "a provider that is not required",
      [exposing(PROVIDER), consuming(API)],
    ],
    [
      /Cross-feature API "shared\.api" exposed by both "a" and "b"/,
      "two providers",
      [exposing("a", "shared.api"), exposing("b", "shared.api")],
    ],
    // The duplicate must be reported before the consumer is matched against one of the two.
    [
      /Cross-feature API "shared\.api" exposed by both/,
      "two providers and a consumer",
      [
        exposing("a", "shared.api"),
        exposing("b", "shared.api"),
        consuming("shared.api", "requires", "a"),
      ],
    ],
  ])("%p: rejects %s", (message, _case, features) => {
    expect(() => boot(...features)).toThrow(message);
  });

  test("exposing the same API twice in one feature throws while the feature is defined", () => {
    const twice = () =>
      defineFeature("dup", (r) => {
        r.exposesApi("api.foo");
        r.exposesApi("api.foo");
      });
    expect(twice).toThrow(/r\.exposesApi\("api\.foo"\) called twice/);
  });

  test("a feature using its own API is warned about on the console", () => {
    const consoleWarn = spyOn(console, "warn").mockImplementation(() => {});
    boot(
      defineFeature("self-loop", (r) => {
        r.exposesApi("self.api");
        r.usesApi("self.api");
      }),
    );
    const messages = consoleWarn.mock.calls.map(([message]) => String(message));
    consoleWarn.mockRestore();
    expect(messages).toContainEqual(expect.stringContaining("typically a refactor leftover"));
  });
});

describe("validateBoot — PII, retention, extensions, APIs and roles in one feature set", () => {
  const piiText = () => createTextField({ personal: "self", find: "none" });
  const adminWrite = (r: FeatureRegistrar, name: string, schema: z.ZodType) =>
    r.writeHandler({
      name,
      schema,
      handler: async () => undefined as never,
      access: { roles: [ROLES.TenantAdmin] },
    });

  test("they boot together", () => {
    const provider = defineFeature(PROVIDER, (r) => {
      r.exposesApi(API);
      r.queryHandler(stubQuery("compliance:query:for-tenant", { result: { profile: "eu-dsgvo" } }));
    });
    const tenantApp = defineFeature("tenant-app", (r) => {
      r.requires({ features: ["user-data-rights", PROVIDER] });
      r.entity(
        createEntity({
          name: "user",
          fields: {
            email: piiText(),
            displayName: piiText(),
            lastLoginAt: createTimestampField({ personal: "self" }),
          },
          retention: { keepFor: "10y", strategy: "blockDelete", reference: "createdAt" },
        }),
      );
      r.entity(
        createEntity({
          name: "comment",
          fields: {
            body: createLongTextField({
              personal: { of: "authorId", whenAbsent: "tenant" },
              find: "none",
              anonymize: () => "[ANONYMIZED]",
            }),
            authorId: { type: "reference", entity: "user" },
          },
        }),
      );
      r.queryHandler(stubQuery("user:list"));
      r.applyExtension({ name: EXT_USER_DATA, entity: "user", export: async () => null });
      r.applyExtension({ name: EXT_USER_DATA, entity: "comment", export: async () => null });
      adminWrite(r, "user:rename", z.object({ id: z.string(), displayName: z.string() }));
    });
    expect(() => boot(provider, consuming(API, "requires"), tenantApp)).not.toThrow();
  });

  test("retention.reference to a missing field is rejected despite valid PII annotations", () => {
    const feature = defineFeature("test", (r) => {
      const retention = {
        keepFor: "30d",
        strategy: "hardDelete",
        reference: "notARealField",
      } as const;
      r.entity(createEntity({ name: "user", fields: { email: piiText() }, retention }));
    });
    expect(() => boot(feature)).toThrow(/retention\.reference "notARealField" does not exist/);
  });

  test("ROLES.TenantAdmin is a valid handler role", () => {
    const feature = defineFeature("test", (r) => {
      r.entity(createEntity({ name: "thing", fields: { ts: createTimestampField() } }));
      adminWrite(r, "thing:create", z.object({}));
    });
    expect(() => boot(feature)).not.toThrow();
  });
});

// Unit tests for resolveRetentionPolicy — pure function, no
// test-stack dependency.

import { describe, expect, test } from "bun:test";
import { createEntity, createTextField } from "@cosmicdrift/kumiko-framework/engine";
import { resolveRetentionPolicy } from "../resolver.ts";

type Input = Parameters<typeof resolveRetentionPolicy>[0];
type Source = ReturnType<typeof resolveRetentionPolicy>["source"];
type Policy = ReturnType<typeof resolveRetentionPolicy>["policy"];

function input(
  entityName: string,
  tenantPreset: Input["tenantPreset"],
  tenantOverride: Input["tenantOverride"] = null,
  entityDef: Input["entityDef"] = null,
): Input {
  return { entityName, entityDef, tenantPreset, tenantOverride };
}

function entityWith(retention?: Parameters<typeof createEntity>[0]["retention"]) {
  return createEntity({
    name: "entity",
    fields: { foo: createTextField({ personal: false, reason: "technical_reference" }) },
    ...(retention && { retention }),
  });
}

describe("resolveRetentionPolicy — Layer-Resolution", () => {
  test.each<[string, Input, Source, Policy]>([
    [
      "Layer 1 Entity-Default applies when neither preset nor override is present",
      input(
        "session",
        null,
        null,
        entityWith({ keepFor: "30d", strategy: "hardDelete", reference: "createdAt" }),
      ),
      "entity-default",
      { keepFor: "30d", strategy: "hardDelete", reference: "createdAt" },
    ],
    [
      "Override for law firm: caseFile 6y blockDelete (not in preset)",
      input("caseFile", "dsgvo-basic", {
        keepFor: "6y",
        strategy: "blockDelete",
        reference: "closedAt",
      }),
      "override",
      { keepFor: "6y", strategy: "blockDelete", reference: "closedAt" },
    ],
  ])("%s", (_title, args, source, policy) => {
    const result = resolveRetentionPolicy(args);

    expect(result.source).toBe(source);
    expect(result.policy).toEqual(policy);
  });

  test.each<[string, Input, Source, Partial<NonNullable<Policy>>]>([
    [
      // dsgvo-basic.session = 30d / hardDelete / lastSeenAt
      "Layer 2 preset overrides Entity-Default",
      input("session", "dsgvo-basic", null, entityWith({ keepFor: "7d", strategy: "hardDelete" })),
      "preset",
      { keepFor: "30d", reference: "lastSeenAt" },
    ],
    [
      "Layer 3 override completely overrides preset",
      input("session", "dsgvo-basic", { keepFor: "7d", strategy: "hardDelete" }),
      "override",
      { keepFor: "7d" },
    ],
    [
      "Override with only keepFor inherits strategy/reference from preset",
      input("session", "dsgvo-basic", { keepFor: "60d" }),
      "override",
      { keepFor: "60d", strategy: "hardDelete", reference: "lastSeenAt" },
    ],
    [
      "dsgvo-hgb invoice is blockDelete 10y (retention obligation)",
      input("invoice", "dsgvo-hgb"),
      "preset",
      { keepFor: "10y", strategy: "blockDelete" },
    ],
    [
      "dsgvo-hgb order is anonymize 6y (Order-PII removed, business data remains)",
      input("order", "dsgvo-hgb"),
      "preset",
      { keepFor: "6y", strategy: "anonymize" },
    ],
  ])("%s", (_title, args, source, policyFields) => {
    const result = resolveRetentionPolicy(args);

    expect(result.source).toBe(source);
    expect(result.policy).toMatchObject(policyFields);
  });
});

describe("resolveRetentionPolicy — no policy and override-incomplete-Guard", () => {
  // dsgvo-basic has no "ticket" entry, so there is no base to fill the gaps from.
  test.each<[string, Input, Source]>([
    [
      "Entity without retention + no preset + no override → policy=null + source=none",
      input("ticket", "dsgvo-basic", null, entityWith()),
      "none",
    ],
    [
      "Override without keepFor + no base → policy=null, source=override-incomplete",
      input("ticket", "dsgvo-basic", { strategy: "hardDelete" }),
      "override-incomplete",
    ],
    [
      "Override without strategy + no base → policy=null, source=override-incomplete",
      input("ticket", null, { keepFor: "30d" }),
      "override-incomplete",
    ],
  ])("%s", (_title, args, source) => {
    const result = resolveRetentionPolicy(args);

    expect(result.source).toBe(source);
    expect(result.policy).toBeNull();
  });

  test("Override without keepFor but preset has one → falls back + source=override", () => {
    // session: keepFor 30d is inherited from the preset
    const result = resolveRetentionPolicy(
      input("session", "dsgvo-basic", { strategy: "softDelete" }),
    );

    expect(result.source).toBe("override");
    expect(result.policy?.keepFor).toBe("30d");
    expect(result.policy?.strategy).toBe("softDelete");
  });
});

describe("resolveRetentionPolicy — Edge-Cases", () => {
  test("default-Preset is empty → falls back to entity-default", () => {
    const entity = entityWith({ keepFor: "30d", strategy: "hardDelete" });

    const result = resolveRetentionPolicy(input("session", "default", null, entity));

    expect(result.source).toBe("entity-default");
  });

  test("Preset has an entry, override has a different entityName → override applies ONLY to its entityName", () => {
    const result = resolveRetentionPolicy(input("audit-log", "dsgvo-hgb"));

    // dsgvo-hgb["audit-log"] = 1y / hardDelete
    expect(result.source).toBe("preset");
    expect(result.policy?.keepFor).toBe("1y");
  });
});

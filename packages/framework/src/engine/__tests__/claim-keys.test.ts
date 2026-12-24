import { describe, expect, test } from "bun:test";
import type { ClaimKeyHandle } from "@cosmicdrift/kumiko-types/handlers";
import { resolveAuthClaims } from "../../pipeline/auth-claims-resolver.ts";
import { createRegistry, defineFeature, readClaim } from "../index.ts";
import type { SessionUser } from "../types/index.ts";

const user: SessionUser = {
  id: "user-1",
  tenantId: "22222222-0000-4000-8000-000000000001",
  roles: ["User"],
};
const plain = defineFeature("plain", () => {});

describe("r.claimKey()", () => {
  // Claim keys are not QNs: they keep the raw camelCase shortName so the authClaims resolver's
  // `<feature>:<innerKey>` merge finds them.
  test("stores and returns the qualified name without kebab conversion", () => {
    const feature = defineFeature("driverOrders", (r) =>
      r.claimKey({ name: "teamId", type: "string" }),
    );

    expect(feature.exports).toEqual({ name: "driverOrders:teamId", type: "string" });
    expect(feature.claimKeys).toEqual({
      teamId: { shortName: "teamId", qualifiedName: "driverOrders:teamId", type: "string" },
    });
    expect(plain.claimKeys).toEqual({});
  });

  test("duplicate short-name within one feature throws", () => {
    expect(() =>
      defineFeature("drivers", (r) => {
        r.claimKey({ name: "teamId", type: "string" });
        r.claimKey({ name: "teamId", type: "number" });
      }),
    ).toThrow(/Claim key "teamId" already declared/);
  });

  test("the registry aggregates the keys of all features", () => {
    const drivers = defineFeature("drivers", (r) => {
      r.claimKey({ name: "teamId", type: "string" });
      r.claimKey({ name: "regionId", type: "number" });
    });
    const billing = defineFeature("billing", (r) => {
      r.claimKey({ name: "plan", type: "string" });
    });
    const registry = createRegistry([drivers, billing]);

    expect([...registry.getAllClaimKeys().keys()].sort()).toEqual([
      "billing:plan",
      "drivers:regionId",
      "drivers:teamId",
    ]);
    expect(registry.getClaimKey("drivers:teamId")).toMatchObject({
      type: "string",
      shortName: "teamId",
    });
    expect(registry.getClaimKey("whoever:xyz")).toBeUndefined();
  });
});

describe("readClaim()", () => {
  test.each<[string, ClaimKeyHandle["type"], Record<string, unknown> | undefined, unknown]>([
    ["a string", "string", { "drivers:key": "eng" }, "eng"],
    ["a number", "number", { "drivers:key": 7 }, 7],
    ["a boolean", "boolean", { "drivers:key": true }, true],
    ["a string[]", "string[]", { "drivers:key": ["dark-mode"] }, ["dark-mode"]],
    [
      "an object",
      "object",
      { "drivers:key": { level: 5, tags: ["a"] } },
      { level: 5, tags: ["a"] },
    ],
    ["undefined without any claims", "string", undefined, undefined],
    ["undefined when the key is missing", "string", { "other:key": "x" }, undefined],
    ["undefined for null", "string", { "drivers:key": null }, undefined],
  ])("returns %s", (_case, type, claims, expected) => {
    expect<unknown>(readClaim({ ...user, claims }, { name: "drivers:key", type })).toEqual(
      expected,
    );
  });
});

describe("r.authClaims()", () => {
  test("keeps every hook of a feature by reference, in order", () => {
    const free = async () => ({ plan: "free" });
    const pro = async () => ({ plan: "pro" });
    const feature = defineFeature("billing", (r) => {
      r.authClaims(free);
      r.authClaims(pro);
    });

    expect(plain.authClaimsHooks).toEqual([]);
    expect(feature.authClaimsHooks).toHaveLength(2);
    expect(feature.authClaimsHooks[0]).toBe(free);
    expect(feature.authClaimsHooks[1]).toBe(pro);
    expect(createRegistry([feature]).getAuthClaimsHooks()).toEqual([
      { featureName: "billing", fn: free },
      { featureName: "billing", fn: pro },
    ]);
  });

  test("the registry aggregates hooks across features, tagged with the feature name", () => {
    const claiming = (name: string) =>
      defineFeature(name, (r) => {
        r.authClaims(async () => ({ teamId: "t-1" }));
      });
    const registry = createRegistry([plain, claiming("drivers"), claiming("billing")]);

    const names = registry.getAuthClaimsHooks().map((hook) => hook.featureName);
    expect(names.sort()).toEqual(["billing", "drivers"]);
    expect(createRegistry([]).getAuthClaimsHooks()).toEqual([]);
  });
});

// Guards against the stages of a claim's lifecycle disagreeing on the key string: the handle name
// of r.claimKey, the prefix the resolver puts on the hook's return, and the lookup in readClaim.
test("a value returned by r.authClaims is readable through the r.claimKey handle", async () => {
  const regionByUser = new Map([["user-1", 42]]);
  const feature = defineFeature("driverOrders", (r) => {
    const regionId = r.claimKey({ name: "regionId", type: "number" });
    r.authClaims(async ({ id }) => ({ regionId: regionByUser.get(id) }));
    return { regionId };
  });

  const claims = await resolveAuthClaims({
    user,
    hooks: createRegistry([feature]).getAuthClaimsHooks(),
    contextFactory: () => ({
      db: {} as never,
      queryAs: async () => {
        throw new Error("unused");
      },
    }),
  });

  expect(claims["driverOrders:regionId"]).toBe(42);
  expect(readClaim({ ...user, claims }, feature.exports.regionId)).toBe(42);
});

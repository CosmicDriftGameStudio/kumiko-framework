import { describe, expect, mock, test } from "bun:test";
import type { AuthClaimsContext, AuthClaimsHookDef } from "@cosmicdrift/kumiko-types/handlers";
import type { SessionUser } from "../../engine/types/index.ts";

import type { Logger } from "../../logging/types.ts";
import { resolveAuthClaims } from "../auth-claims-resolver.ts";

const testUser: SessionUser = {
  id: "11111111-0000-4000-8000-000000000001",
  tenantId: "22222222-0000-4000-8000-000000000001",
  roles: ["User"],
};

// The resolver doesn't actually USE the AuthClaimsContext — it passes it
// through to each hook. For unit tests we only need the shape; we don't
// construct a real TenantDb.
const stubContext: AuthClaimsContext = {
  db: {} as AuthClaimsContext["db"],
  queryAs: async () => {
    throw new Error("queryAs not implemented in stub");
  },
};

type Claims = Record<string, unknown>;
type Extra = { log?: Logger; strict?: boolean };

function makeTestLogger() {
  const warn = mock();
  const log: Logger = { warn, info: mock(), error: mock(), debug: mock(), child: () => log };
  return { log, warn };
}

const hook = (featureName: string, claims: Claims): AuthClaimsHookDef => ({
  featureName,
  fn: async () => claims,
});

const throwingHook = (featureName: string, message: string): AuthClaimsHookDef => ({
  featureName,
  fn: async () => {
    throw new Error(message);
  },
});

const resolve = (hooks: readonly AuthClaimsHookDef[], extra: Extra = {}) =>
  resolveAuthClaims({ user: testUser, hooks, contextFactory: () => stubContext, ...extra });

describe("resolveAuthClaims — empty", () => {
  test("zero hooks registered → empty record, contextFactory not called", async () => {
    const factory = mock();
    const result = await resolveAuthClaims({
      user: testUser,
      hooks: [],
      contextFactory: factory,
    });
    expect(result).toEqual({});
    expect(factory).not.toHaveBeenCalled();
  });
});

describe("resolveAuthClaims — single hook", () => {
  test("feature's keys get prefixed with <featureName>:", async () => {
    const result = await resolve([hook("drivers", { teamId: "t-1", regionId: "r-7" })]);
    expect(result).toEqual({ "drivers:teamId": "t-1", "drivers:regionId": "r-7" });
  });

  test("receives the user and context handed in", async () => {
    const fn = mock(async () => ({}));
    const factory = mock(() => stubContext);
    await resolveAuthClaims({
      user: testUser,
      hooks: [{ featureName: "any", fn }],
      contextFactory: factory,
    });
    expect(fn).toHaveBeenCalledWith(testUser, stubContext);
    expect(factory).toHaveBeenCalledWith(testUser);
    expect(factory).toHaveBeenCalledTimes(1);
  });
});

describe("resolveAuthClaims — multiple hooks", () => {
  test("two features run in parallel and both contribute claims", async () => {
    const ordering: string[] = [];
    const recording = (featureName: string, claims: Claims): AuthClaimsHookDef => ({
      featureName,
      fn: async () => {
        ordering.push(featureName);
        return claims;
      },
    });
    const result = await resolve([
      recording("drivers", { teamId: "t-1" }),
      recording("billing", { plan: "pro" }),
    ]);
    expect(result).toEqual({ "drivers:teamId": "t-1", "billing:plan": "pro" });
    // Promise.allSettled fires both; order of push() can vary but both must run.
    expect(ordering.sort()).toEqual(["billing", "drivers"]);
  });

  test("auto-prefix eliminates cross-feature collisions on the SAME inner key", async () => {
    const result = await resolve([
      hook("drivers", { teamId: "t-drivers" }),
      hook("billing", { teamId: "t-billing" }),
    ]);
    expect(result).toEqual({ "drivers:teamId": "t-drivers", "billing:teamId": "t-billing" });
  });
});

describe("resolveAuthClaims — same-feature duplicate hooks", () => {
  test("last-wins within one feature", async () => {
    // Two r.authClaims() calls in the same feature both return `plan`.
    // The second registration wins (matches the JWT-layer spread semantics).
    const result = await resolve([
      hook("billing", { plan: "free" }),
      hook("billing", { plan: "enterprise" }),
    ]);
    expect(result["billing:plan"]).toBe("enterprise");
  });
});

describe("resolveAuthClaims — error policy (best-effort)", () => {
  test("one hook throws → its feature contributes nothing, others unaffected", async () => {
    const { log, warn } = makeTestLogger();
    const result = await resolve(
      [throwingHook("broken", "db blew up"), hook("healthy", { teamId: "t-1" })],
      { log },
    );
    // healthy feature's claims make it into the record; broken feature's do not.
    expect(result).toEqual({ "healthy:teamId": "t-1" });
    // The warn should mention the feature name so ops can pinpoint the hook.
    expect(warn).toHaveBeenCalledTimes(1);
    const [warnMsg, warnData] = warn.mock.calls[0] ?? [];
    expect(String(warnMsg)).toContain("authClaims");
    expect(warnData).toMatchObject({ featureName: "broken" });
  });

  test("every hook throws → result is still an object (login does not fail)", async () => {
    const { log } = makeTestLogger();
    const result = await resolve([throwingHook("a", "x"), throwingHook("b", "y")], { log });
    expect(result).toEqual({});
  });
});

describe("resolveAuthClaims — strict mode", () => {
  test("a throwing hook fails the resolution, its message stays in the log only", async () => {
    const { log, warn } = makeTestLogger();
    const failing = resolve(
      [throwingHook("broken", "secret internal detail"), hook("healthy", { teamId: "t-1" })],
      { log, strict: true },
    );
    await expect(failing).rejects.toThrow('r.authClaims hook of feature "broken" failed');
    await expect(failing).rejects.not.toThrow(/secret internal detail/);
    expect(warn.mock.calls[0]?.[1]).toMatchObject({ err: "secret internal detail" });
  });

  test("without a failing hook strict mode returns the same claims", async () => {
    const result = await resolve([hook("healthy", { teamId: "t-1" })], { strict: true });
    expect(result).toEqual({ "healthy:teamId": "t-1" });
  });
});

describe("resolveAuthClaims — reserved separator guard", () => {
  test("a key containing ':' is dropped with a warning (keeps prefix owned by framework)", async () => {
    const { log, warn } = makeTestLogger();
    // A feature that tries to sneak in its own prefix would bypass
    // auto-prefix intent — so we reject such keys rather than double-prefix.
    const result = await resolve([hook("smart", { "evil:teamId": "nope", okKey: "yes" })], { log });
    expect(result).toEqual({ "smart:okKey": "yes" });
    expect(warn).toHaveBeenCalledTimes(1);
  });
});

describe("resolveAuthClaims — declaredKeys drift warning", () => {
  test("hook returns a key NOT in declaredKeys → warn, but claim still lands in JWT", async () => {
    const { log, warn } = makeTestLogger();
    // Feature declared `teamId` but the hook also returns `rouge` — the
    // resolver flags it (typo/rename protection) but still merges it in,
    // honoring best-effort.
    const declared = {
      ...hook("drivers", { teamId: "t-1", rouge: "x" }),
      declaredKeys: new Set(["teamId"]),
    };
    const result = await resolve([declared], { log });
    expect(result).toEqual({ "drivers:teamId": "t-1", "drivers:rouge": "x" });
    expect(warn).toHaveBeenCalledTimes(1);
    const [, data] = warn.mock.calls[0] ?? [];
    expect(data).toMatchObject({ featureName: "drivers", undeclaredKey: "rouge" });
  });

  test("declaredKeys undefined → never warn, backwards-compat for ad-hoc hooks", async () => {
    const { log, warn } = makeTestLogger();
    // No declaredKeys on this hook — legacy hooks don't opt in.
    await resolve([hook("legacy", { anything: 1, else: 2 })], { log });
    expect(warn).not.toHaveBeenCalled();
  });

  test("all returned keys declared → silent", async () => {
    const { log, warn } = makeTestLogger();
    const declared = {
      ...hook("drivers", { teamId: "t-1", regionId: 7 }),
      declaredKeys: new Set(["teamId", "regionId"]),
    };
    await resolve([declared], { log });
    expect(warn).not.toHaveBeenCalled();
  });
});

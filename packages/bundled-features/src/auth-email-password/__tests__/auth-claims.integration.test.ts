import { beforeEach, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { buildEntityTable } from "@cosmicdrift/kumiko-framework/db";
import type { TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { createEntity, createTextField, defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { TestUsers, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import {
  createTestEnvelopeCipher,
  resetTestTables,
  setupTestStackForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import { setupTestStack } from "@cosmicdrift/kumiko-testing/stack";
import { identityFeatures } from "../../__tests__/feature-bundles.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { hashPassword } from "../../shared/index.ts";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { seedTenantMembership } from "../../tenant/testing.ts";
import { UserHandlers } from "../../user/index.ts";
import { userTable } from "../../user/schema/user.ts";
import { createAuthEmailPasswordFeature } from "../feature.ts";
import { AuthErrors, AuthHandlers } from "../web/constants.ts";

// Sample-style extension feature that shows the real-world shape of a claims
// hook: look something up in a tenant-scoped table and stuff it into the JWT.
// Keeping the hook inline (no separate file) so the test stays self-contained
// and a reader can see in one glance what's being asserted.
function makeProfileFeature(data: {
  getSegment: (userId: string, tenantId: TenantId) => string | undefined;
}) {
  return defineFeature("profile", (r) => {
    // A hook returning a feature-scoped claim — `segment` lands under
    // `user.claims["profile:segment"]` after login thanks to the auto-prefix.
    r.authClaims(async (user) => {
      const seg = data.getSegment(user.id, user.tenantId);
      return seg ? { segment: seg } : {};
    });
  });
}

// Second feature — proves two independent hooks can coexist with no collisions
// because the prefix is the feature name.
function makeBillingFeature(plans: Map<TenantId, string>) {
  return defineFeature("billing", (r) => {
    r.authClaims(async (user) => {
      const plan = plans.get(user.tenantId);
      return plan ? { plan } : {};
    });
  });
}

const systemAdmin = TestUsers.systemAdmin;
const encryptionKey = randomBytes(32).toString("base64");
const tenantA = testTenantId(1);
const tenantB = testTenantId(2);
const PASSWORD = "pw-long-enough";

// Segment data keyed by (userId, tenantId) so different tenants return
// different claim values for the SAME user — this is what we assert in the
// switch-tenant test.
const segmentsByUserAndTenant = new Map<string, string>();
const plansByTenant = new Map<TenantId, string>();

function stackOptions(
  features: ReturnType<typeof defineFeature>[],
  extraContext: Record<string, unknown> = {},
) {
  const encryption = createTestEnvelopeCipher(encryptionKey);
  const resolver = createConfigResolver({ cipher: encryption });
  return {
    features: [...identityFeatures(), createAuthEmailPasswordFeature(), ...features],
    extraContext: { configResolver: resolver, configEncryption: encryption, ...extraContext },
    authConfig: {
      membershipQuery: "tenant:query:memberships",
      loginHandler: AuthHandlers.login,
      loginErrorStatusMap: {
        [AuthErrors.invalidCredentials]: 401,
        [AuthErrors.noMembership]: 403,
      },
    },
  };
}

const stack = setupTestStackForSuite(() =>
  stackOptions([
    makeProfileFeature({
      getSegment: (userId, tenantId) => segmentsByUserAndTenant.get(`${userId}|${tenantId}`),
    }),
    makeBillingFeature(plansByTenant),
  ]),
);

beforeEach(async () => {
  await resetTestTables(stack.db, [userTable, tenantMembershipsTable, eventsTable]);
  segmentsByUserAndTenant.clear();
  plansByTenant.clear();
});

async function seedUser(email: string, target = stack): Promise<string> {
  const created = await target.http.writeOk<{ id: string }>(
    UserHandlers.create,
    {
      email,
      passwordHash: await hashPassword(PASSWORD),
      displayName: email.split("@")[0] ?? "user",
    },
    systemAdmin,
  );
  return created.id;
}

async function addMembership(
  userId: string,
  tenantId: TenantId,
  role: string,
  target = stack,
): Promise<void> {
  await seedTenantMembership(target.db, { userId, tenantId, roles: [role] });
}

async function loginOk(email: string, target = stack) {
  const res = await target.http.raw("POST", "/api/auth/login", { email, password: PASSWORD });
  expect(res.status).toBe(200);
  const body = await res.json();
  expect(body.isSuccess).toBe(true);
  const token = body.token as string;
  return { token, payload: await target.jwt.verify(token) };
}

async function switchToTenantB(token: string) {
  const res = await stack.http.raw(
    "POST",
    "/api/auth/switch-tenant",
    { tenantId: tenantB },
    { Authorization: `Bearer ${token}` },
  );
  expect(res.status).toBe(200);
  return stack.jwt.verify((await res.json()).token as string);
}

// A dedicated stack with its own features: one user in tenant A logs in once.
async function loginOnOwnStack(options: Parameters<typeof setupTestStack>[0], email: string) {
  const localStack = await setupTestStack(options);
  try {
    await addMembership(await seedUser(email, localStack), tenantA, "User", localStack);
    return (await loginOk(email, localStack)).payload;
  } finally {
    await localStack.cleanup();
  }
}

function capturingLogger() {
  const warnCalls: Array<{ msg: string; data?: Record<string, unknown> }> = [];
  const log = {
    info: () => {},
    warn: (msg: string, data?: Record<string, unknown>) => {
      warnCalls.push({ msg, ...(data && { data }) });
    },
    error: () => {},
    debug: () => {},
    child() {
      return this;
    },
  };
  return { warnCalls, log };
}

describe("scenario 1: login populates claims via r.authClaims hooks", () => {
  test("two features each contribute their prefixed claim into the JWT", async () => {
    const userId = await seedUser("joe@example.com");
    await addMembership(userId, tenantA, "User");
    segmentsByUserAndTenant.set(`${userId}|${tenantA}`, "premium");
    plansByTenant.set(tenantA, "pro");

    const { payload } = await loginOk("joe@example.com");

    expect(payload.claims).toEqual({ "profile:segment": "premium", "billing:plan": "pro" });
  });

  test("no feature returns data → token has no claims field (not an empty object)", async () => {
    // Both feature data maps are empty, so each hook returns {}.
    await addMembership(await seedUser("nomatch@example.com"), tenantA, "User");

    const { payload } = await loginOk("nomatch@example.com");

    // The JWT layer only adds `claims` when there's at least one key, so the
    // client never sees `claims: {}` dead weight.
    expect(payload.claims).toBeUndefined();
  });
});

describe("scenario 2: switch-tenant recomputes claims (no stale tenant-A claims in tenant-B token)", () => {
  // Member of A (login lands there, first membership) and Admin of B.
  async function loginMemberOfBothTenants(email: string, seedClaims: (userId: string) => void) {
    const userId = await seedUser(email);
    await addMembership(userId, tenantA, "User");
    await addMembership(userId, tenantB, "Admin");
    segmentsByUserAndTenant.set(`${userId}|${tenantA}`, "premium");
    plansByTenant.set(tenantA, "pro");
    seedClaims(userId);

    const session = await loginOk(email);
    expect(session.payload.tenantId).toBe(tenantA);
    expect(session.payload.claims).toEqual({
      "profile:segment": "premium",
      "billing:plan": "pro",
    });
    return session.token;
  }

  test("switching to tenant B wipes tenant-A claims and reads tenant-B data", async () => {
    // Re-signing the old claims instead of recomputing would leak A's claims
    // into B's token — a real identity-leak bug.
    const tokenA = await loginMemberOfBothTenants("multi@example.com", (userId) => {
      segmentsByUserAndTenant.set(`${userId}|${tenantB}`, "starter");
      plansByTenant.set(tenantB, "free");
    });

    const payloadB = await switchToTenantB(tokenA);

    expect(payloadB.tenantId).toBe(tenantB);
    expect(payloadB.roles).toEqual(["Admin"]);
    expect(payloadB.claims).toEqual({ "profile:segment": "starter", "billing:plan": "free" });
  });

  test("switching to a tenant with no matching claim data → claims field absent on the new JWT", async () => {
    const tokenA = await loginMemberOfBothTenants("sparse@example.com", () => {});

    const payloadB = await switchToTenantB(tokenA);

    expect(payloadB.claims).toBeUndefined();
  });
});

describe("scenario 2.5: reserved separator + multi-feature isolation", () => {
  test("one feature returns key with ':' → only that key dropped, other features merge cleanly", async () => {
    // An inner key containing ":" would otherwise let a feature spoof another
    // feature's prefix. The clean companion proves the drop is per-key.
    const polluter = defineFeature("polluter", (r) => {
      r.authClaims(async () => ({
        "other:teamId": "injected", // must be dropped
        legitKey: "ok", // must survive
      }));
    });
    const clean = defineFeature("cleanliness", (r) => {
      r.authClaims(async () => ({ mood: "tidy" }));
    });

    const payload = await loginOnOwnStack(stackOptions([polluter, clean]), "sep@example.com");

    expect(payload.claims).toEqual({ "polluter:legitKey": "ok", "cleanliness:mood": "tidy" });
    expect(payload.claims).not.toHaveProperty("other:teamId");
  });
});

describe("scenario 2.6: multi-feature drift warnings fire independently", () => {
  test("feature A + feature B both return undeclared keys → each logs its own warning", async () => {
    const { warnCalls, log } = capturingLogger();
    // Each feature declares one key and also returns an undeclared one.
    const featA = defineFeature("alpha", (r) => {
      r.claimKey({ name: "teamId", type: "string" });
      r.authClaims(async () => ({ teamId: "t1", stray: "drift-a" }));
    });
    const featB = defineFeature("beta", (r) => {
      r.claimKey({ name: "plan", type: "string" });
      r.authClaims(async () => ({ plan: "pro", extra: "drift-b" }));
    });

    await loginOnOwnStack(stackOptions([featA, featB], { log }), "drift@example.com");

    // Two distinct drift warnings — per-feature, per-key, not collapsed.
    const drifts = warnCalls.filter((w) => w.msg.includes("not declared via r.claimKey()"));
    expect(drifts).toHaveLength(2);
    expect(drifts.map((w) => w.data?.["featureName"]).sort()).toEqual(["alpha", "beta"]);
    expect(drifts.map((w) => w.data?.["undeclaredKey"]).sort()).toEqual(["extra", "stray"]);
  });
});

describe("scenario 3: a broken claims hook does not break login", () => {
  test("hook throws → login still succeeds, broken feature simply contributes nothing, warn logged with featureName+err", async () => {
    const { warnCalls, log } = capturingLogger();
    const brokenFeature = defineFeature("broken", (r) => {
      r.authClaims(async () => {
        throw new Error("pretend the DB exploded");
      });
    });
    const healthyFeature = defineFeature("drivers", (r) => {
      r.authClaims(async () => ({ teamId: "t-42" }));
    });

    const payload = await loginOnOwnStack(
      stackOptions([brokenFeature, healthyFeature], { log }),
      "broken@example.com",
    );

    expect(payload.claims).toEqual({ "drivers:teamId": "t-42" });
    // Ops needs this breadcrumb (feature name + message) to find the bug.
    const threwLog = warnCalls.find((w) => w.msg.includes("hook threw"));
    expect(threwLog).toBeDefined();
    expect(threwLog?.data?.["featureName"]).toBe("broken");
    expect(threwLog?.data?.["err"]).toBe("pretend the DB exploded");
  });
});

const missingProbeTable = buildEntityTable(
  createEntity({
    name: "missing-claims-probe",
    table: "read_missing_claims_probe",
    fields: {
      note: createTextField({ required: true, personal: false, reason: "technical_reference" }),
    },
  }),
);

describe("scenario 3b: a claims hook with failing SQL does not poison the login transaction", () => {
  test("broken SQL in one hook → login 200, the healthy hook's claim is present, the broken one absent", async () => {
    const brokenSqlFeature = defineFeature("brokensql", (r) => {
      r.authClaims(async (_user, ctx) => {
        await ctx.db.selectMany(missingProbeTable);
        return { never: "reached" };
      });
    });
    const membershipCountFeature = defineFeature("memberships", (r) => {
      r.authClaims(async (_user, ctx) => {
        const rows = await ctx.db.selectMany(tenantMembershipsTable);
        return { count: rows.length };
      });
    });

    const payload = await loginOnOwnStack(
      stackOptions([brokenSqlFeature, membershipCountFeature]),
      "sql@example.com",
    );

    expect(payload.claims).toEqual({ "memberships:count": 1 });
  });
});

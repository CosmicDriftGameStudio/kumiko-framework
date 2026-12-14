import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import {
  createInMemoryLoginRateLimiter,
  PAT_RATE_LIMITED_CODE,
  patAuthRejectHttpStatus,
} from "@cosmicdrift/kumiko-framework/api";
import {
  configureBlindIndexKey,
  configurePiiSubjectKms,
  InMemoryKmsAdapter,
  isPiiCiphertext,
} from "@cosmicdrift/kumiko-framework/crypto";
import { selectMany, updateMany } from "@cosmicdrift/kumiko-framework/db";
import type { SessionUser, TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { createInMemoryFileProvider } from "@cosmicdrift/kumiko-framework/files";
import { testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import {
  createTestEnvelopeCipher,
  resetBlindIndexKeyForTests,
  resetPiiSubjectKmsForTests,
} from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import * as z from "zod";
import { createAuthEmailPasswordFeature } from "../../auth-email-password/feature.ts";
import { AuthHandlers } from "../../auth-email-password/web/constants.ts";
import { createAuthFoundationFeature, resolveTokenVerifier } from "../../auth-foundation/index.ts";
import { createConfigFeature } from "../../config/index.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { configValuesTable } from "../../config/table.ts";
import { makeSessionHelpers } from "../../sessions/__tests__/test-helpers.ts";
import { SessionQueries } from "../../sessions/constants.ts";
import { createSessionsFeature } from "../../sessions/feature.ts";
import { userSessionEntity } from "../../sessions/schema/user-session.ts";
import { createTenantFeature } from "../../tenant/index.ts";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { tenantEntity } from "../../tenant/schema/tenant.ts";
import { deleteMembershipViaEventStore } from "../../tenant/testing.ts";
import { createUserFeature } from "../../user/feature.ts";
import { USER_STATUS, UserHandlers, UserQueries } from "../../user/index.ts";
import { userEntity } from "../../user/schema/user.ts";
import { softDeleteUserViaEventStore, updateUserViaEventStore } from "../../user/testing.ts";
import { createPersonalAccessTokensFeature } from "../feature.ts";
import { apiTokenEntity, apiTokenTable } from "../schema/api-token.ts";
import {
  PAT_DEFAULT_EXPIRES_IN_DAYS,
  PatErrors,
  PatHandlers,
  PatQueries,
} from "../web/constants.ts";
import type { PatScopeConfig } from "../web/scopes.ts";

// Full loop, no mocks: mint a PAT via the create handler → use it as a bearer
// token over real HTTP. The resolver hashes it, resolves live roles, and the
// API boundary enforces the granted scopes. Proves the security matrix:
// allowed → 200, out-of-scope → 403 (while a JWT user could call it),
// revoked/expired/unknown/membership-removed → 401.

// Only the PAT gate reads this; every tenant has the feature on.
const ALL_FEATURES_ON: ReadonlySet<string> = new Set(["personal-access-tokens"]);

let stack: TestStack;
let h: ReturnType<typeof makeSessionHelpers>;

// `personal-access-tokens:query:mine` is now a paged handler — every caller
// reads `response.rows` instead of a blank array.
type PatRowsEnvelope<T> = { readonly rows: readonly T[]; readonly nextCursor: string | null };

const encryptionKey = randomBytes(32).toString("base64");
const TENANT: TenantId = testTenantId(1);

// Resolves the caller's own membership the way a sign-in style handler does; the framework runs the
// membershipQuery (a system-scope handler) for it.
const MEMBERSHIP_PROBE = "pat-membership-probe:query:own-membership";
const membershipProbeFeature = defineFeature("pat-membership-probe", (r) => {
  r.queryHandler({
    name: "own-membership",
    schema: z.object({}),
    access: { openToAll: { reason: "probe: any signed-in caller resolves its own membership" } },
    escapeHatch: {
      reason: "probe resolves the membership via ctx.auth",
      grants: ["systemIdentity"],
    },
    handler: async (_query, ctx) => {
      const membership = await ctx.auth.resolveActiveMembership(ctx.user.id, ctx.user.tenantId);
      return { resolved: membership !== null && membership !== undefined };
    },
  });
});

// One domain "tokens" whose read set is exactly the two PAT queries —
// deliberately NOT sessions:query:user-session:mine, so that QN is the
// out-of-scope probe. Granted as "tokens:read".
const SCOPES: PatScopeConfig = {
  tokens: {
    label: "Tokens",
    read: [PatQueries.mine, PatQueries.availableScopes, MEMBERSHIP_PROBE],
  },
};

async function mintToken(
  actor: SessionUser,
  opts?: {
    scopes?: string[];
    expiresInDays?: number;
    currentPassword?: string;
    mfaCode?: string;
  },
): Promise<string> {
  const res = await stack.http.writeOk<{ id: string; token: string }>(
    PatHandlers.create,
    {
      name: "test",
      scopes: opts?.scopes ?? ["tokens:read"],
      currentPassword: opts?.currentPassword ?? "pw",
      ...(opts?.expiresInDays ? { expiresInDays: opts.expiresInDays } : {}),
      ...(opts?.mfaCode ? { mfaCode: opts.mfaCode } : {}),
    },
    actor,
  );
  return res.token;
}

beforeAll(async () => {
  const encryption = createTestEnvelopeCipher(encryptionKey);
  const resolver = createConfigResolver({ cipher: encryption });

  stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createUserFeature(),
      createTenantFeature(),
      createAuthEmailPasswordFeature(),
      createSessionsFeature(),
      createPersonalAccessTokensFeature({ scopes: SCOPES }),
      createAuthFoundationFeature(),
      membershipProbeFeature,
    ],
    extraContext: { configResolver: resolver, configEncryption: encryption },
    authConfig: {
      membershipQuery: "tenant:query:memberships",
      loginHandler: AuthHandlers.login,
      // PAT registers itself as a tokenVerifier provider (auth-foundation)
      // instead of the app wiring a dedicated patResolver — resolved
      // generically here, same as run-prod-app/run-dev-app do.
      tokenVerifier: (raw: string) =>
        resolveTokenVerifier(
          {
            db: stack.db,
            redis: stack.redis.redis,
            effectiveFeatures: () => ALL_FEATURES_ON,
            registry: stack.registry,
          },
          raw,
        ),
      // Low per-token cap so the rate-limit test can exhaust it. Other tests do
      // ≤2 requests per (distinct) token, so this ceiling never trips them.
      patRateLimiter: createInMemoryLoginRateLimiter(3, 60_000),
    },
    // Only exercised by the route-guard describe block below (POST/GET
    // /api/files) — proves the guard blocks a PAT there even though the
    // route is actually mounted and reachable for a JWT/cookie caller.
    files: { storageProvider: createInMemoryFileProvider() },
  });
  h = makeSessionHelpers(stack, TENANT);

  await unsafeCreateEntityTable(stack.db, userEntity);
  await unsafeCreateEntityTable(stack.db, tenantEntity);
  await unsafeCreateEntityTable(stack.db, userSessionEntity);
  await unsafeCreateEntityTable(stack.db, apiTokenEntity);
  await unsafePushTables(stack.db, { configValuesTable, tenantMembershipsTable });
});

afterAll(async () => {
  await stack.cleanup();
});

async function actorFor(email: string): Promise<SessionUser> {
  const { userId } = await h.seedUser(email, "pw");
  return { id: userId, tenantId: TENANT, roles: ["User"] };
}

// Raw login → JWT (no sid: session callbacks aren't wired here, and the PAT
// path doesn't need them). Used only to prove a non-PAT bearer skips the gate.
async function loginToken(email: string): Promise<string> {
  const res = await stack.http.raw("POST", "/api/auth/login", { email, password: "pw" });
  expect(res.status).toBe(200);
  return ((await res.json()) as { token: string }).token;
}

describe("PAT auth", () => {
  test("granted scope → 200", async () => {
    const actor = await actorFor("granted@example.com");
    const token = await mintToken(actor);
    const res = await h.authedPost("/api/query", token, {
      type: PatQueries.availableScopes,
      payload: {},
    });
    expect(res.status).toBe(200);
  });

  test("a token resolves its own membership; the membership query itself stays out of reach over /api/query", async () => {
    const actor = await actorFor("membership@example.com");
    const token = await mintToken(actor);

    const probe = await h.authedPost("/api/query", token, { type: MEMBERSHIP_PROBE, payload: {} });
    expect(probe.status).toBe(200);
    expect(((await probe.json()) as { data: { resolved: boolean } }).data.resolved).toBe(true);

    const direct = await h.authedPost("/api/query", token, {
      type: "tenant:query:memberships",
      payload: { userId: actor.id },
    });
    expect(direct.status).toBe(403);
  });

  test("out-of-scope QN → 403 (but a JWT user may call it)", async () => {
    const actor = await actorFor("scope@example.com");
    const token = await mintToken(actor);
    const denied = await h.authedPost("/api/query", token, {
      type: SessionQueries.mine,
      payload: {},
    });
    expect(denied.status).toBe(403);

    const jwt = await loginToken("scope@example.com");
    const allowed = await h.authedPost("/api/query", jwt, {
      type: SessionQueries.mine,
      payload: {},
    });
    expect(allowed.status).toBe(200);
  });

  test("unknown token → 401", async () => {
    const res = await h.authedPost("/api/query", "kpat_deadbeef", {
      type: PatQueries.availableScopes,
      payload: {},
    });
    expect(res.status).toBe(401);
  });

  test("revoked token → 401", async () => {
    const actor = await actorFor("revoked@example.com");
    const token = await mintToken(actor);
    const { rows } = await stack.http.queryOk<PatRowsEnvelope<{ id: string }>>(
      PatQueries.mine,
      {},
      actor,
    );
    const id = rows[0]?.id;
    expect(id).toBeDefined();
    await stack.http.writeOk(PatHandlers.revoke, { id }, actor);
    const res = await h.authedPost("/api/query", token, {
      type: PatQueries.availableScopes,
      payload: {},
    });
    expect(res.status).toBe(401);
  });

  test("expired token → 401", async () => {
    const actor = await actorFor("expired@example.com");
    const token = await mintToken(actor);
    const past = Temporal.Now.instant().subtract({ hours: 1 });
    const { rows } = await stack.http.queryOk<PatRowsEnvelope<{ id: string }>>(
      PatQueries.mine,
      {},
      actor,
    );
    await updateMany(stack.db, apiTokenTable, { expiresAt: past }, { id: rows[0]?.id });
    const res = await h.authedPost("/api/query", token, {
      type: PatQueries.availableScopes,
      payload: {},
    });
    expect(res.status).toBe(401);
  });

  test("per-token rate limit → 429 once the cap is exceeded", async () => {
    const actor = await actorFor("ratelimit@example.com");
    const token = await mintToken(actor);
    for (let i = 0; i < 3; i++) {
      const ok = await h.authedPost("/api/query", token, {
        type: PatQueries.availableScopes,
        payload: {},
      });
      expect(ok.status).toBe(200);
    }
    const limited = await h.authedPost("/api/query", token, {
      type: PatQueries.availableScopes,
      payload: {},
    });
    expect(limited.status).toBe(patAuthRejectHttpStatus.pat_rate_limited);
    expect(await limited.json()).toMatchObject({ error: { code: PAT_RATE_LIMITED_CODE } });
  });

  test("membership removed → 401 (live roles, no snapshot)", async () => {
    const actor = await actorFor("removed@example.com");
    const token = await mintToken(actor);
    const ok = await h.authedPost("/api/query", token, {
      type: PatQueries.availableScopes,
      payload: {},
    });
    expect(ok.status).toBe(200);
    await deleteMembershipViaEventStore(stack.db, { userId: actor.id, tenantId: actor.tenantId });
    const res = await h.authedPost("/api/query", token, {
      type: PatQueries.availableScopes,
      payload: {},
    });
    expect(res.status).toBe(401);
  });

  test("user status Deleted → 401 (blocked principal, same as an unknown token)", async () => {
    const actor = await actorFor("deleted-status@example.com");
    const token = await mintToken(actor);
    const ok = await h.authedPost("/api/query", token, {
      type: PatQueries.availableScopes,
      payload: {},
    });
    expect(ok.status).toBe(200);

    await updateUserViaEventStore(stack.db, actor.id, { status: USER_STATUS.Deleted });
    const res = await h.authedPost("/api/query", token, {
      type: PatQueries.availableScopes,
      payload: {},
    });
    expect(res.status).toBe(401);
  });

  test("soft-deleted user (status still active) → 401", async () => {
    const actor = await actorFor("soft-deleted@example.com");
    const token = await mintToken(actor);
    const ok = await h.authedPost("/api/query", token, {
      type: PatQueries.availableScopes,
      payload: {},
    });
    expect(ok.status).toBe(200);

    await softDeleteUserViaEventStore(stack.db, actor.id);

    const res = await h.authedPost("/api/query", token, {
      type: PatQueries.availableScopes,
      payload: {},
    });
    expect(res.status).toBe(401);
  });
});

describe("PAT with active KMS: token name is userOwned PII", () => {
  test("create stores ciphertext at rest, list returns the plaintext name", async () => {
    configurePiiSubjectKms(new InMemoryKmsAdapter());
    configureBlindIndexKey(Buffer.alloc(32, 7).toString("base64"));
    try {
      const actor = await actorFor("kms-pat@example.com");
      const token = await mintToken(actor);

      const { rows } = await stack.http.queryOk<PatRowsEnvelope<{ id: string; name: string }>>(
        PatQueries.mine,
        {},
        actor,
      );
      expect(rows[0]?.name).toBe("test");

      const stored = await selectMany<{ name: string }>(stack.db, apiTokenTable, {
        id: rows[0]?.id,
      });
      expect(isPiiCiphertext(stored[0]?.name)).toBe(true);

      // The token still works (the resolver reads tokenHash, never name).
      const res = await h.authedPost("/api/query", token, {
        type: PatQueries.availableScopes,
        payload: {},
      });
      expect(res.status).toBe(200);
    } finally {
      resetPiiSubjectKmsForTests();
      resetBlindIndexKeyForTests();
    }
  });
});

describe("PAT create: re-auth (#security)", () => {
  test("missing currentPassword → rejected, no token minted", async () => {
    const actor = await actorFor("reauth-missing@example.com");
    const err = await stack.http.writeErr(
      PatHandlers.create,
      { name: "test", scopes: ["tokens:read"] },
      actor,
    );
    expect(err.httpStatus).toBeGreaterThanOrEqual(400);
    const { rows } = await stack.http.queryOk<PatRowsEnvelope<{ id: string }>>(
      PatQueries.mine,
      {},
      actor,
    );
    expect(rows).toHaveLength(0);
  });

  test("wrong currentPassword → rejected, no token minted", async () => {
    const actor = await actorFor("reauth-wrong@example.com");
    const err = await stack.http.writeErr(
      PatHandlers.create,
      { name: "test", scopes: ["tokens:read"], currentPassword: "not-the-password" },
      actor,
    );
    expect(err.details).toMatchObject({ reason: PatErrors.reauthRequired });
    const { rows } = await stack.http.queryOk<PatRowsEnvelope<{ id: string }>>(
      PatQueries.mine,
      {},
      actor,
    );
    expect(rows).toHaveLength(0);
  });

  test("expiresInDays omitted → defaults to ~90 days, not never-expiring", async () => {
    const actor = await actorFor("reauth-expiry@example.com");
    await mintToken(actor);
    const { rows } = await stack.http.queryOk<
      PatRowsEnvelope<{ id: string; expiresAt: string | null }>
    >(PatQueries.mine, {}, actor);
    expect(rows[0]?.expiresAt).not.toBeNull();
    const expiresAt = Temporal.Instant.from(rows[0]?.expiresAt as string);
    const expected = Temporal.Now.instant().add({ hours: 24 * PAT_DEFAULT_EXPIRES_IN_DAYS });
    const driftHours = Math.abs(expiresAt.since(expected).total({ unit: "hours" }));
    expect(driftHours).toBeLessThan(1);
  });
});

describe("PAT create: MFA re-auth gate", () => {
  let mfaStack: TestStack;
  let mfaH: ReturnType<typeof makeSessionHelpers>;
  let stubbedMfaMethod: "totp" | "email" | undefined;

  beforeAll(async () => {
    const encryption = createTestEnvelopeCipher(encryptionKey);
    const resolver = createConfigResolver({ cipher: encryption });
    mfaStack = await setupTestStack({
      features: [
        createConfigFeature(),
        createUserFeature(),
        createTenantFeature(),
        createAuthEmailPasswordFeature(),
        createSessionsFeature(),
        createPersonalAccessTokensFeature({
          scopes: SCOPES,
          // Stub verifier: always enrolled, code never accepted — exercises
          // the real gate over HTTP without depending on auth-mfa's TOTP
          // machinery (same shape as sessions' massRevokeSpy tests).
          mfaVerifier: async () => ({ enrolled: true, ok: false, method: stubbedMfaMethod }),
        }),
        createAuthFoundationFeature(),
      ],
      extraContext: { configResolver: resolver, configEncryption: encryption },
      authConfig: {
        membershipQuery: "tenant:query:memberships",
        loginHandler: AuthHandlers.login,
        tokenVerifier: (raw: string) =>
          resolveTokenVerifier(
            {
              db: mfaStack.db,
              redis: mfaStack.redis.redis,
              effectiveFeatures: () => ALL_FEATURES_ON,
              registry: mfaStack.registry,
            },
            raw,
          ),
        patRateLimiter: createInMemoryLoginRateLimiter(10, 60_000),
      },
    });
    mfaH = makeSessionHelpers(mfaStack, TENANT);
    await unsafeCreateEntityTable(mfaStack.db, userEntity);
    await unsafeCreateEntityTable(mfaStack.db, tenantEntity);
    await unsafeCreateEntityTable(mfaStack.db, userSessionEntity);
    await unsafeCreateEntityTable(mfaStack.db, apiTokenEntity);
    await unsafePushTables(mfaStack.db, { configValuesTable, tenantMembershipsTable });
  });

  afterAll(async () => {
    await mfaStack.cleanup();
  });

  test("a mail-code second factor with the right password gets its own refusal, no token minted", async () => {
    stubbedMfaMethod = "email";
    try {
      const { userId } = await mfaH.seedUser("mfa-mail-factor@example.com", "pw");
      const actor: SessionUser = { id: userId, tenantId: TENANT, roles: ["User"] };
      const err = await mfaStack.http.writeErr(
        PatHandlers.create,
        { name: "test", scopes: ["tokens:read"], currentPassword: "pw" },
        actor,
      );
      expect(err.details).toMatchObject({ reason: PatErrors.reauthCodeUnsupported });
      const wrongPassword = await mfaStack.http.writeErr(
        PatHandlers.create,
        { name: "test", scopes: ["tokens:read"], currentPassword: "nope" },
        actor,
      );
      expect(wrongPassword.details).toMatchObject({ reason: PatErrors.reauthRequired });
      const { rows } = await mfaStack.http.queryOk<PatRowsEnvelope<{ id: string }>>(
        PatQueries.mine,
        {},
        actor,
      );
      expect(rows).toHaveLength(0);
    } finally {
      stubbedMfaMethod = undefined;
    }
  });

  test("MFA-enrolled user without mfaCode → rejected, no token minted", async () => {
    const { userId } = await mfaH.seedUser("mfa-missing-code@example.com", "pw");
    const actor: SessionUser = { id: userId, tenantId: TENANT, roles: ["User"] };
    const err = await mfaStack.http.writeErr(
      PatHandlers.create,
      { name: "test", scopes: ["tokens:read"], currentPassword: "pw" },
      actor,
    );
    expect(err.details).toMatchObject({ reason: PatErrors.reauthRequired });
    const { rows } = await mfaStack.http.queryOk<PatRowsEnvelope<{ id: string }>>(
      PatQueries.mine,
      {},
      actor,
    );
    expect(rows).toHaveLength(0);
  });

  test("MFA-enrolled user with wrong mfaCode → rejected, no token minted", async () => {
    const { userId } = await mfaH.seedUser("mfa-wrong-code@example.com", "pw");
    const actor: SessionUser = { id: userId, tenantId: TENANT, roles: ["User"] };
    const err = await mfaStack.http.writeErr(
      PatHandlers.create,
      { name: "test", scopes: ["tokens:read"], currentPassword: "pw", mfaCode: "000000" },
      actor,
    );
    expect(err.details).toMatchObject({ reason: PatErrors.reauthRequired });
    const { rows } = await mfaStack.http.queryOk<PatRowsEnvelope<{ id: string }>>(
      PatQueries.mine,
      {},
      actor,
    );
    expect(rows).toHaveLength(0);
  });
});

describe("PAT revoke on password change (#security)", () => {
  test("changing password revokes all of the user's live PAT tokens", async () => {
    const actor = await actorFor("pat-revoke-pwchange@example.com");
    const token = await mintToken(actor);
    const preCheck = await h.authedPost("/api/query", token, {
      type: PatQueries.availableScopes,
      payload: {},
    });
    expect(preCheck.status).toBe(200);

    await stack.http.writeOk(
      AuthHandlers.changePassword,
      { oldPassword: "pw", newPassword: "NewPassw0rd!42" },
      actor,
    );

    const rows = await selectMany<{ revokedAt: string | null }>(stack.db, apiTokenTable, {
      userId: actor.id,
    });
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((row) => row.revokedAt !== null)).toBe(true);

    const res = await h.authedPost("/api/query", token, {
      type: PatQueries.availableScopes,
      payload: {},
    });
    expect(res.status).toBe(401);
  });

  test("editing a non-password field does NOT revoke PAT tokens", async () => {
    const actor = await actorFor("pat-no-revoke-other-field@example.com");
    const token = await mintToken(actor);

    const me = await stack.http.queryOk<{ version: number }>(UserQueries.me, {}, actor);
    await stack.http.writeOk(
      UserHandlers.update,
      { id: actor.id, version: me.version, changes: { displayName: "New Name" } },
      actor,
    );

    const res = await h.authedPost("/api/query", token, {
      type: PatQueries.availableScopes,
      payload: {},
    });
    expect(res.status).toBe(200);
  });
});

describe("PAT list projection", () => {
  test("the minted plaintext token is returned exactly once and never by query:mine", async () => {
    const actor = await actorFor("secret-once@example.com");
    const token = await mintToken(actor);

    const first = await stack.http.queryOk<PatRowsEnvelope<{ prefix: string }>>(
      PatQueries.mine,
      {},
      actor,
    );
    expect(JSON.stringify(first)).not.toContain(token);
    expect(first.rows[0]?.prefix).toBeDefined();

    // A second read confirms this isn't a one-request fluke — the plaintext
    // never lands in the projection at all, so a later read can't leak it
    // either.
    const second = await stack.http.queryOk<PatRowsEnvelope<{ prefix: string }>>(
      PatQueries.mine,
      {},
      actor,
    );
    expect(JSON.stringify(second)).not.toContain(token);
  });

  test("another user's tokens never appear in query:mine", async () => {
    const actorA = await actorFor("owner-a@example.com");
    const actorB = await actorFor("owner-b@example.com");
    await mintToken(actorA);
    await mintToken(actorB);

    const { rows: rowsA } = await stack.http.queryOk<PatRowsEnvelope<{ id: string }>>(
      PatQueries.mine,
      {},
      actorA,
    );
    const { rows: rowsB } = await stack.http.queryOk<PatRowsEnvelope<{ id: string }>>(
      PatQueries.mine,
      {},
      actorB,
    );
    expect(rowsA).toHaveLength(1);
    expect(rowsB).toHaveLength(1);
    expect(rowsA[0]?.id).not.toBe(rowsB[0]?.id);
  });

  test("revoke of another user's token fails and leaves it usable", async () => {
    const actorA = await actorFor("revoke-owner-a@example.com");
    const actorB = await actorFor("revoke-owner-b@example.com");
    const tokenA = await mintToken(actorA);
    const { rows } = await stack.http.queryOk<PatRowsEnvelope<{ id: string }>>(
      PatQueries.mine,
      {},
      actorA,
    );
    const tokenAId = rows[0]?.id;
    expect(tokenAId).toBeDefined();

    const err = await stack.http.writeErr(PatHandlers.revoke, { id: tokenAId }, actorB);
    expect(err.details).toMatchObject({ reason: PatErrors.ownershipDenied });

    const res = await h.authedPost("/api/query", tokenA, {
      type: PatQueries.availableScopes,
      payload: {},
    });
    expect(res.status).toBe(200);
  });

  test("status column reflects revoked/expired/active", async () => {
    const actor = await actorFor("status-column@example.com");
    await mintToken(actor);
    const active = await stack.http.queryOk<PatRowsEnvelope<{ id: string; status: string }>>(
      PatQueries.mine,
      {},
      actor,
    );
    expect(active.rows[0]?.status).toBe("active");

    await stack.http.writeOk(PatHandlers.revoke, { id: active.rows[0]?.id }, actor);
    const revoked = await stack.http.queryOk<PatRowsEnvelope<{ id: string; status: string }>>(
      PatQueries.mine,
      {},
      actor,
    );
    expect(revoked.rows[0]?.status).toBe("revoked");

    const expiredActor = await actorFor("status-column-expired@example.com");
    await mintToken(expiredActor);
    const beforeExpiry = await stack.http.queryOk<PatRowsEnvelope<{ id: string }>>(
      PatQueries.mine,
      {},
      expiredActor,
    );
    const past = Temporal.Now.instant().subtract({ hours: 1 });
    await updateMany(
      stack.db,
      apiTokenTable,
      { expiresAt: past },
      { id: beforeExpiry.rows[0]?.id },
    );
    const expired = await stack.http.queryOk<PatRowsEnvelope<{ id: string; status: string }>>(
      PatQueries.mine,
      {},
      expiredActor,
    );
    expect(expired.rows[0]?.status).toBe("expired");
  });
});

describe("PAT route guard: dispatcher routes only (#security)", () => {
  test("PAT → GET /api/sse → 403, even with a granted scope", async () => {
    const actor = await actorFor("route-guard-sse@example.com");
    const token = await mintToken(actor);
    const res = await stack.http.raw("GET", "/api/sse", undefined, {
      Authorization: `Bearer ${token}`,
    });
    expect(res.status).toBe(403);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("access_denied");
  });

  test("PAT → POST /api/files → 403 (route is mounted — a JWT gets past the guard to the 400 validation)", async () => {
    const actor = await actorFor("route-guard-files-post@example.com");
    const token = await mintToken(actor);
    const patRes = await h.authedPost("/api/files", token);
    expect(patRes.status).toBe(403);

    const jwt = await loginToken("route-guard-files-post@example.com");
    const jwtRes = await h.authedPost("/api/files", jwt);
    expect(jwtRes.status).toBe(400);
  });

  test("PAT → GET /api/files/:id → 403 (a JWT gets past the guard to the 404 not_found)", async () => {
    const actor = await actorFor("route-guard-files-get@example.com");
    const token = await mintToken(actor);
    const patRes = await stack.http.raw("GET", "/api/files/does-not-exist", undefined, {
      Authorization: `Bearer ${token}`,
    });
    expect(patRes.status).toBe(403);

    const jwt = await loginToken("route-guard-files-get@example.com");
    const jwtRes = await stack.http.raw("GET", "/api/files/does-not-exist", undefined, {
      Authorization: `Bearer ${jwt}`,
    });
    expect(jwtRes.status).toBe(404);
  });

  test("PAT → GET /api/auth/tenants → 403 (a JWT reaches the real 200)", async () => {
    const actor = await actorFor("route-guard-tenants@example.com");
    const token = await mintToken(actor);
    const patRes = await stack.http.raw("GET", "/api/auth/tenants", undefined, {
      Authorization: `Bearer ${token}`,
    });
    expect(patRes.status).toBe(403);

    const jwt = await loginToken("route-guard-tenants@example.com");
    const jwtRes = await stack.http.raw("GET", "/api/auth/tenants", undefined, {
      Authorization: `Bearer ${jwt}`,
    });
    expect(jwtRes.status).toBe(200);
  });
});

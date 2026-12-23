// Anonymous, email-verified deletion flow (apex, lockout-safe).
//
// Step 1 (request-deletion-by-email): anonymous and enumeration-safe; signs an
// HMAC token and sends the verification mail through delivery. Step 2
// (confirm-deletion-by-token): anonymous; verifies the token and starts the
// grace period.
// Exercises the complete flow through real /api/write calls without auth
// (anonymousAccess).

import { beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { createAuthFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/auth-foundation";
import { UNKNOWN_CLIENT_IP } from "@cosmicdrift/kumiko-framework/api";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { createTestUser, testTenantId, testUserId } from "@cosmicdrift/kumiko-framework/seeding";
import {
  resetTestTables,
  seedRowViaEventStore,
  setupTestStackForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import { createInMemoryTransport } from "../../channel-email/index.ts";
import {
  createComplianceProfilesFeature,
  tenantComplianceProfileTable,
} from "../../compliance-profiles/index.ts";
import { createDataRetentionFeature } from "../../data-retention/index.ts";
import { createDeliveryTestContext } from "../../delivery/index.ts";
import { deliveryAttemptsTable } from "../../delivery/tables.ts";
import { createSessionsFeature } from "../../sessions/index.ts";
import { createUserFeature } from "../../user/feature.ts";
import { USER_STATUS, userTable } from "../../user/index.ts";
import { signDeletionToken } from "../deletion-token.ts";
import { createUserDataRightsFeature } from "../feature.ts";
import {
  deletionMailFeatures,
  prepareDeletionMailStack,
  verifyTokenFromMail,
} from "./deletion-mail-stack.ts";

const REQUEST_BY_EMAIL = "user-data-rights:write:request-deletion-by-email";
const CONFIRM_BY_TOKEN = "user-data-rights:write:confirm-deletion-by-token";
const CANCEL_DELETION = "user-data-rights:write:cancel-deletion";
const DELETION_SECRET = "test-deletion-secret-0123456789abcdef";
const VERIFY_URL = "https://app.example.test/delete-account/confirm";

const tenantA = testTenantId(1);
const aliceUser = createTestUser({ id: 42, tenantId: tenantA, roles: ["Member"] });
const ALICE_EMAIL = "alice.anon@example.com";

const transport = createInMemoryTransport();

const stack = setupTestStackForSuite(() => ({
  features: [
    createUserFeature(),
    createDataRetentionFeature(),
    createComplianceProfilesFeature(),
    createAuthFoundationFeature(),
    createSessionsFeature(),
    createUserDataRightsFeature({
      deletionTokenSecret: DELETION_SECRET,
      deletionVerifyUrl: VERIFY_URL,
      mailDefaults: { appName: "Acme" },
    }),
    ...deletionMailFeatures(transport),
  ],
  extraContext: (deps) => createDeliveryTestContext(deps),
  anonymousAccess: { defaultTenantId: tenantA },
}));

beforeAll(async () => {
  await prepareDeletionMailStack(stack);
});

beforeEach(async () => {
  transport.sent.length = 0;
  await resetTestTables(stack.db, [
    userTable,
    tenantComplianceProfileTable,
    eventsTable,
    deliveryAttemptsTable,
  ]);
  // Both handlers are rate-limited per IP (10/60s) and stack.http.raw has no socket address, so
  // every test shares the "unknown" bucket.
  await stack.redis.flushNamespace();
});

async function seedAlice(
  status: string = USER_STATUS.Active,
  email: string = ALICE_EMAIL,
  id: string = aliceUser.id,
  db = stack.db,
) {
  await seedRowViaEventStore(db, userTable, {
    id,
    email,
    passwordHash: "hashed",
    displayName: "Alice",
    locale: "de",
    emailVerified: true,
    roles: '["Member"]',
    status,
    gracePeriodEnd: null,
  });
}

// The client carries the per-stack key prefix (see rate-limit/bucket.ts for the key layout).
async function resetUnknownIpRateLimitBuckets(): Promise<void> {
  await stack.redis.redis.del(
    `kumiko:rl:ip+handler:${UNKNOWN_CLIENT_IP}:${REQUEST_BY_EMAIL}`,
    `kumiko:rl:ip+handler:${UNKNOWN_CLIENT_IP}:${CONFIRM_BY_TOKEN}`,
  );
}

const anonymousWrite = (type: string, payload: object, target = stack) =>
  target.http.raw("POST", "/api/write", { type, payload });
const requestByEmail = (email: string = ALICE_EMAIL) => anonymousWrite(REQUEST_BY_EMAIL, { email });
const confirm = (token: string) => anonymousWrite(CONFIRM_BY_TOKEN, { token });

function tokenFromLastVerifyCall(email: string = ALICE_EMAIL): string {
  const mail = transport.sent.find((m) => m.to === email);
  if (!mail) throw new Error(`no verify mail sent to ${email}`);
  return verifyTokenFromMail(mail, VERIFY_URL);
}

async function requestToken(email: string = ALICE_EMAIL): Promise<string> {
  await requestByEmail(email);
  return tokenFromLastVerifyCall(email);
}

async function statusOf(id: string = aliceUser.id): Promise<string | undefined> {
  const rows = await selectMany(stack.db, userTable, { id });
  return rows[0]?.status;
}

async function expectSuccess(res: Response): Promise<void> {
  expect(res.status).toBe(200);
  expect(((await res.json()) as { isSuccess: boolean }).isSuccess).toBe(true);
}

// The anonymous endpoint answers every error path with the same generic reason and never leaks the
// user's status.
async function expectGenericTokenRefusal(res: Response): Promise<void> {
  const body = (await res.json()) as { error: { details?: { reason?: string } } };
  expect(body.error.details?.reason).toBe("invalid_or_expired_token");
  const serialized = JSON.stringify(body.error);
  expect(serialized).not.toContain("currentStatus");
  expect(serialized).not.toContain(USER_STATUS.DeletionRequested);
}

describe("anonymous deletion flow", () => {
  test("request-by-email (anonymous) for active user → success + Verify-Mail with token", async () => {
    await seedAlice();

    await expectSuccess(await requestByEmail());

    expect(transport.sent).toHaveLength(1);
    expect(transport.sent[0]?.to).toBe(ALICE_EMAIL);
    expect(tokenFromLastVerifyCall().length).toBeGreaterThan(0);
    // Status remains unchanged until confirm starts the grace period.
    expect(await statusOf()).toBe(USER_STATUS.Active);
  });

  test("request-by-email in other casing finds the account", async () => {
    await seedAlice();

    const res = await requestByEmail("Alice.Anon@Example.COM");

    expect(res.status).toBe(200);
    expect(transport.sent.map((mail) => mail.to)).toEqual([ALICE_EMAIL]);
  });

  test("confirm-by-token (anonymous) with valid token → grace period started", async () => {
    await seedAlice();

    const res = await confirm(await requestToken());

    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      isSuccess: boolean;
      data: { status: string; gracePeriodEnd: string };
    };
    expect(body.isSuccess).toBe(true);
    expect(body.data.status).toBe(USER_STATUS.DeletionRequested);
    expect(body.data.gracePeriodEnd.length).toBeGreaterThan(0);

    const rows = await selectMany(stack.db, userTable, { id: aliceUser.id });
    expect(rows[0]?.status).toBe(USER_STATUS.DeletionRequested);
    expect(rows[0]?.gracePeriodEnd).not.toBeNull();
  });

  // Pre-cancel replay: the user is still pending, so the Active-state guard rejects it. The
  // replay-after-cancel test covers the requestId.
  test("confirm-replay (anonymous): second confirm with same token → 422, status unchanged", async () => {
    await seedAlice();
    const token = await requestToken();

    const first = await confirm(token);
    expect(first.status).toBe(200);
    expect(await statusOf()).toBe(USER_STATUS.DeletionRequested);

    const second = await confirm(token);
    expect(second.status).toBe(422);
    expect(await statusOf()).toBe(USER_STATUS.DeletionRequested);
    await expectGenericTokenRefusal(second);
  });

  // Probabilistic: real HTTP calls without sleep, the interleaving width varies per run, hence 20
  // repetitions.
  test("concurrent confirm-by-token: two simultaneous redemptions of the same token leave exactly one winner", async () => {
    for (let i = 0; i < 20; i++) {
      // A fresh user per iteration: a per-iteration TRUNCATE blew the test timeout under load.
      const iterationId = testUserId(1000 + i);
      const iterationEmail = `alice.concurrent.${i}@example.com`;
      // The loop would trip the IP limiter. Delete the two buckets only: flushNamespace SCANs the
      // whole shared Redis keyspace, hundreds of ms per iteration.
      await resetUnknownIpRateLimitBuckets();
      await seedAlice(USER_STATUS.Active, iterationEmail, iterationId);
      const token = await requestToken(iterationEmail);

      const [first, second] = await Promise.all([confirm(token), confirm(token)]);

      expect([first.status, second.status].sort()).toEqual([200, 422]);
      // Exactly ONE lifecycle transition, not a last-write-wins state from two applied writes.
      expect(await statusOf(iterationId)).toBe(USER_STATUS.DeletionRequested);
      await expectGenericTokenRefusal(first.status === 422 ? first : second);
    }
  });

  test("replay-after-cancel: token after cancel-deletion does NOT re-arm → 422, remains Active", async () => {
    await seedAlice();
    const token = await requestToken();
    expect((await confirm(token)).status).toBe(200);
    expect(await statusOf()).toBe(USER_STATUS.DeletionRequested);

    // Cancel during the grace period clears pendingDeletionRequestId.
    await stack.http.writeOk(CANCEL_DELETION, {}, aliceUser);
    expect(await statusOf()).toBe(USER_STATUS.Active);

    // Still within its TTL, but the HMAC purpose no longer matches.
    const replay = await confirm(token);
    expect(replay.status).toBe(422);
    expect(await statusOf()).toBe(USER_STATUS.Active);
  });

  // A presence-only marker check would accept token1 again; the requestId match rejects it.
  test("supersede: old token does NOT re-arm after a second request sets a new requestId", async () => {
    await seedAlice();
    const token1 = await requestToken();
    await confirm(token1);
    await stack.http.writeOk(CANCEL_DELETION, {}, aliceUser);
    expect(await statusOf()).toBe(USER_STATUS.Active);

    transport.sent.length = 0;
    const token2 = await requestToken();
    expect(token2).not.toBe(token1);

    const replayOld = await confirm(token1);
    expect(replayOld.status).toBe(422);
    expect(await statusOf()).toBe(USER_STATUS.Active);

    // Control case: the current token arms the grace period normally.
    const confirmNew = await confirm(token2);
    expect(confirmNew.status).toBe(200);
    expect(await statusOf()).toBe(USER_STATUS.DeletionRequested);
  });

  test.each<[string, string, string]>([
    ["non-existent email (enumeration-safe)", USER_STATUS.Active, "ghost@example.com"],
    ["non-active user", USER_STATUS.DeletionRequested, ALICE_EMAIL],
  ])("request-by-email for %s → success, NO email", async (_case, status, email) => {
    await seedAlice(status);

    await expectSuccess(await requestByEmail(email));

    expect(transport.sent).toHaveLength(0);
    expect(await selectMany(stack.db, deliveryAttemptsTable, {})).toHaveLength(0);
  });

  test("confirm with garbage token → 422, status unchanged", async () => {
    await seedAlice();
    const res = await confirm("not.a.realtoken");
    expect(res.status).toBe(422);
    expect(await statusOf()).toBe(USER_STATUS.Active);
  });

  test("confirm with incorrectly signed token → 422", async () => {
    await seedAlice();
    // A genuine request first, else the no-outstanding-request guard rejects before the signature.
    await requestByEmail();
    const { token } = signDeletionToken(
      aliceUser.id,
      "forged-request-id",
      60,
      "the-wrong-secret-totally-different",
    );
    const res = await confirm(token);
    expect(res.status).toBe(422);
    expect(await statusOf()).toBe(USER_STATUS.Active);
  });
});

describe("anonymous deletion flow — not configured (no secret)", () => {
  const bareTransport = createInMemoryTransport();

  const bareStack = setupTestStackForSuite(() => ({
    features: [
      createUserFeature(),
      createDataRetentionFeature(),
      createComplianceProfilesFeature(),
      createAuthFoundationFeature(),
      createSessionsFeature(),
      createUserDataRightsFeature({ mailDefaults: { appName: "Acme" } }),
      ...deletionMailFeatures(bareTransport),
    ],
    extraContext: (deps) => createDeliveryTestContext(deps),
    anonymousAccess: { defaultTenantId: tenantA },
  }));

  beforeAll(async () => {
    await prepareDeletionMailStack(bareStack);
    await seedAlice(USER_STATUS.Active, ALICE_EMAIL, aliceUser.id, bareStack.db);
  });

  test("request-by-email without secret → success no-op, NO email", async () => {
    const res = await anonymousWrite(REQUEST_BY_EMAIL, { email: ALICE_EMAIL }, bareStack);
    await expectSuccess(res);
    expect(bareTransport.sent).toHaveLength(0);
  });

  test("confirm without secret → 422", async () => {
    const { token } = signDeletionToken(aliceUser.id, "req-id", 60, DELETION_SECRET);
    const res = await anonymousWrite(CONFIRM_BY_TOKEN, { token }, bareStack);
    expect(res.status).toBe(422);
  });
});

// createAccessInvalidationEventConsumer — the last
// leg of the push-based mid-stream access revocation. Proves the
// consumer reacts to the two real event sources it's specced against:
//
//   - sessions:event:session-revoked, both the self-service revoke
//     path AND the privileged, cross-tenant revoke-all-for-user (DSGVO
//     Art.18 account-freeze, appended anchored on SYSTEM_TENANT_ID).
//   - tenant-membership.updated / .deleted (role change / member removal),
//     where userId is read from the membership row (updated) or the
//     previous-snapshot (deleted) rather than payload.changes.
//
// Asserted directly against stack.sseBroker.subscribeAccessInvalidation —
// no real SSE connection or HTTP-stream needed, mirrors how sse-broker.test.ts
// tests the broker itself. Mid-stream teardown (the actual AccessDeniedError
// thrown into an open dispatch-stream) is not this one.
//
// Every write below MUST go through the real write handlers (never a
// hand-crafted StoredEvent) — that's what pins the hardcoded event-type
// literals in access-invalidation-consumer.ts to their actual bundled-features sources. A
// future "simplification" to synthetic events would silently destroy that
// guard.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import {
  createAuthFoundationFeature,
  revokeAllUserCredentials,
} from "@cosmicdrift/kumiko-bundled-features/auth-foundation";
import type { SessionCreator } from "@cosmicdrift/kumiko-framework/api";
import { fetchOne, selectMany } from "@cosmicdrift/kumiko-framework/db";
import { createSystemUser } from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { TestUsers, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import {
  createLateBoundHolder,
  createTestEnvelopeCipher,
  expectSuccess,
  resetTestTables,
} from "@cosmicdrift/kumiko-testing/helpers";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { createAuthEmailPasswordFeature } from "../auth-email-password/feature.ts";
import { AuthHandlers } from "../auth-email-password/web/constants.ts";
import { createConfigResolver } from "../config/resolver.ts";
import { createPersonalAccessTokensFeature } from "../personal-access-tokens/feature.ts";
import { apiTokenTable } from "../personal-access-tokens/schema/api-token.ts";
import { PatHandlers } from "../personal-access-tokens/web/constants.ts";
import type { PatScopeConfig } from "../personal-access-tokens/web/scopes.ts";
import { makeSessionHelpers } from "../sessions/__tests__/test-helpers.ts";
import { SessionHandlers } from "../sessions/constants.ts";
import { createSessionsFeature } from "../sessions/feature.ts";
import { userSessionTable } from "../sessions/schema/user-session.ts";
import { createSessionCallbacks, type SessionCallbacks } from "../sessions/session-callbacks.ts";
import { sessionCallbacksFromLateBound, withMintedSession } from "../sessions/testing.ts";
import { tenantMembershipsTable } from "../tenant/membership-table.ts";
import { TenantHandlers } from "../tenant/web/constants.ts";
import { UserHandlers, UserQueries } from "../user/index.ts";
import { userTable } from "../user/schema/user.ts";
import { identityFeatures } from "./feature-bundles.ts";

let stack: TestStack;
let h: ReturnType<typeof makeSessionHelpers>;
let sessionCreator: SessionCreator;
const callbacks = createLateBoundHolder<SessionCallbacks>("session-callbacks");

const encryptionKey = randomBytes(32).toString("base64");
const TENANT = testTenantId(1);

const PAT_SCOPES: PatScopeConfig = {
  probe: { label: "Probe", read: ["personal-access-tokens:query:mine"] },
};

// Collects every userId the consumer pushed an invalidation for during the
// running test, in push order. Reset in beforeEach.
let invalidated: string[];
let unsubscribe: (() => void) | undefined;

function trackInvalidation(userId: string): void {
  unsubscribe = stack.sseBroker.subscribeAccessInvalidation?.(userId, () => {
    invalidated.push(userId);
  });
}

beforeAll(async () => {
  const encryption = createTestEnvelopeCipher(encryptionKey);
  const resolver = createConfigResolver({ cipher: encryption });
  const bound = sessionCallbacksFromLateBound(callbacks);

  stack = await setupTestStack({
    features: [
      ...identityFeatures(),
      createAuthEmailPasswordFeature(),
      createAuthFoundationFeature(),
      createSessionsFeature(),
      createPersonalAccessTokensFeature({ scopes: PAT_SCOPES }),
    ],
    extraContext: { configResolver: resolver, configEncryption: encryption },
    authConfig: {
      ...bound.asAuthConfig(),
      membershipQuery: "tenant:query:memberships",
      loginHandler: AuthHandlers.login,
    },
  });
  callbacks.set(createSessionCallbacks({ db: stack.db }));
  h = makeSessionHelpers(stack, TENANT, bound.asAuthConfig().sessionCreator);
  const boundSessionCreator = bound.asAuthConfig().sessionCreator;
  if (!boundSessionCreator) throw new Error("sessionCreator not bound — check setup order");
  sessionCreator = boundSessionCreator;
});

afterAll(async () => {
  await stack.cleanup();
});

beforeEach(async () => {
  await resetTestTables(stack.db, [
    userTable,
    tenantMembershipsTable,
    userSessionTable,
    apiTokenTable,
    eventsTable,
  ]);
  invalidated = [];
  unsubscribe?.();
  unsubscribe = undefined;
});

async function seedTracked(email: string, password = "pw-long-enough"): Promise<string> {
  const { userId } = await h.seedUser(email, password);
  trackInvalidation(userId);
  return userId;
}

async function loginTracked(email: string, password = "pw-long-enough") {
  const { userId } = await h.seedUser(email, password);
  const { token, sid } = await h.login(email, password);
  trackInvalidation(userId);
  return { userId, token, sid };
}

async function writeAs(token: string, type: string, payload: unknown): Promise<Response> {
  const res = await h.authedPost("/api/write", token, { type, payload });
  expect(res.status).toBe(200);
  return res;
}

async function adminWrite(type: string, payload: unknown) {
  const admin = await withMintedSession(sessionCreator, TestUsers.systemAdmin);
  return stack.http.writeOk(type, payload, admin);
}

const changePassword = (token: string) =>
  writeAs(token, AuthHandlers.changePassword, {
    oldPassword: "old-pw-long-enough",
    newPassword: "new-pw-long-enough",
  });

const mintPat = (token: string) =>
  writeAs(token, PatHandlers.create, { name: "probe", scopes: ["probe:read"] });

async function expectAppended(type: string): Promise<void> {
  const events = await selectMany(stack.db, eventsTable, { type });
  expect(events.length).toBeGreaterThan(0);
}

async function expectInvalidations(...userIds: string[]): Promise<void> {
  await stack.eventDispatcher?.runOnce();
  expect(invalidated).toEqual(userIds);
}

describe("access-invalidation event consumer", () => {
  test("session-revoked (self-service revoke) pushes an invalidation for that user", async () => {
    const { userId, token, sid } = await loginTracked("revoke1@example.com");
    await writeAs(token, SessionHandlers.revoke, { id: sid });

    await expectInvalidations(userId);
  });

  test("session-revoked via the privileged cross-tenant revoke-all-for-user (SYSTEM_TENANT_ID) still routes on payload.userId", async () => {
    const { userId } = await loginTracked("revoke2@example.com");

    // The system identity exists in-process only (jobs, event consumers): a
    // forged system token is stripped by JWT verify, so this drives the dispatcher.
    const result = await stack.dispatcher.write(
      SessionHandlers.revokeAllForUser,
      { userId },
      createSystemUser(TENANT),
    );
    expectSuccess(result);

    // The write itself is anchored on SYSTEM_TENANT_ID (not TENANT) — this
    // is exactly the asymmetry the handoff comment warns about. If the
    // consumer routed on event.tenantId instead of payload.userId, this
    // event would never surface here.
    await expectAppended("sessions:event:session-revoked");
    await expectInvalidations(userId);
  });

  test("tenant-membership.updated (role change) reads userId from the membership row and invalidates", async () => {
    const userId = await seedTracked("rolechange@example.com");

    const result = await adminWrite(TenantHandlers.updateMemberRoles, {
      userId,
      tenantId: TENANT,
      roles: ["Admin"],
    });
    expect(result).toBeTruthy();

    await expectInvalidations(userId);
  });

  test("tenant-membership.deleted (member removed) reads userId from the previous snapshot and invalidates", async () => {
    const userId = await seedTracked("removed@example.com");

    const result = await adminWrite(TenantHandlers.removeMember, { userId, tenantId: TENANT });
    expect(result).toBeTruthy();

    await expectInvalidations(userId);
  });

  test("tenant-membership.created (new member added) does not push an invalidation", async () => {
    // A genuine tenant-membership.created event, not h.seedUser's direct-DB
    // seedTenantMembership bypass — go through the real addMember write
    // handler so this negative case exercises the actual event the
    // consumer must ignore, not just "some other unrelated event type".
    const created = await stack.http.writeOk<{ id: string }>(
      UserHandlers.create,
      { email: "newmember@example.com", displayName: "newmember" },
      TestUsers.systemAdmin,
    );
    trackInvalidation(created.id);

    await adminWrite(TenantHandlers.addMember, {
      userId: created.id,
      tenantId: TENANT,
      roles: ["User"],
    });

    await expectAppended("tenant-membership.created");
    await expectInvalidations();
  });

  test("password change pushes an invalidation for that user", async () => {
    const { userId, token } = await loginTracked("pwchange@example.com", "old-pw-long-enough");

    // The industry-standard "password change signs you out everywhere" flow
    // — goes through the credentialRevoker (the user feature's postSave
    // hook on passwordHash changes), NOT one of the *.write.ts handlers.
    // This is exactly the gap a security review caught: the revoke did a raw
    // updateMany with no event, so an already-open SSE stream survived a
    // password change.
    await changePassword(token);

    await expectInvalidations(userId);
  });

  test("revokeAllUserCredentials pushes a session invalidation", async () => {
    const { userId } = await loginTracked("mfarevoke@example.com");

    // No keepSessionId → revokes every live session, as auth-mfa's enable-confirm-preauth does.
    await revokeAllUserCredentials(stack.registry, stack.db, userId, {});
    const liveRows = await selectMany(stack.db, userSessionTable, { userId, revokedAt: null });
    expect(liveRows).toHaveLength(0);

    await expectInvalidations(userId);
  });

  test("user:update (global role change) revokes sessions and pushes an invalidation", async () => {
    const { userId, sid } = await loginTracked("globalrolechange@example.com");

    const admin = await withMintedSession(sessionCreator, TestUsers.systemAdmin);
    const detail = await stack.http.queryOk<Record<string, unknown>>(
      UserQueries.detail,
      { id: userId },
      admin,
    );
    const result = await stack.http.writeOk(
      UserHandlers.update,
      { id: userId, version: detail["version"], changes: { roles: ["SystemAdmin"] } },
      admin,
    );
    expect(result).toBeTruthy();

    await expectInvalidations(userId);

    const sessionRow = await fetchOne<{ revokedAt: unknown }>(stack.db, userSessionTable, {
      id: sid,
    });
    expect(sessionRow).toBeTruthy();
    expect(sessionRow?.revokedAt).not.toBeNull();
  });

  test("session-revoked via logout (sessionRevoker, streamScope: revoked-sessions) still pushes an invalidation for that user", async () => {
    const { userId, token } = await loginTracked("logout-invalidates@example.com");

    // The raw sessionRevoker callback behind /api/auth/logout used to append
    // no event at all — it now sets streamScope: "revoked-sessions"
    // instead of the old userwide default, but a broad
    // subscribeAccessInvalidation listener (no credential passed here, same
    // as every other test in this file) still fires: this proves the new
    // narrow scope still reaches the consumer, not just the pre-existing
    // userwide paths above.
    const logoutRes = await h.authedPost("/api/auth/logout", token);
    expect(logoutRes.status).toBe(200);

    await expectAppended("sessions:event:session-revoked");
    await expectInvalidations(userId);
  });

  test("pat-revoked (self-service PAT revoke) pushes an invalidation for that user", async () => {
    const { userId, token } = await loginTracked("pat-revoke-invalidates@example.com");

    const mint = await mintPat(token);
    const { data } = (await mint.json()) as { data: { id: string } };
    await writeAs(token, PatHandlers.revoke, { id: data.id });

    await expectAppended("personal-access-tokens:event:pat-revoked");
    await expectInvalidations(userId);
  });

  test("revokeAllPatTokensForUser (password-change auto-revoke) pushes an invalidation for that user", async () => {
    const { userId, token } = await loginTracked(
      "pat-mass-invalidates@example.com",
      "old-pw-long-enough",
    );

    await mintPat(token);
    await changePassword(token);
    await expectAppended("personal-access-tokens:event:pat-revoked");

    // A password change fires both the sessions revoke (userwide,
    // session-revoked) and the PAT revoke
    // (pat-tokens-scoped, pat-revoked) — the broad listener here (no
    // credential passed) fires once per publish, so twice for the same user.
    await expectInvalidations(userId, userId);
  });
});

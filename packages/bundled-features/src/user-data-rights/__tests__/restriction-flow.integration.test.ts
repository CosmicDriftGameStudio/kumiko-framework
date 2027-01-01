// Freezing an account (Art. 18): who may do it, what it ends, and that the status is in the events,
// so rebuilding the users does not lift it.
import { beforeAll, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  type SessionUser,
  SYSTEM_TENANT_ID,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { archiveStream, eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import {
  createProjectionStateTable,
  rebuildProjection,
} from "@cosmicdrift/kumiko-framework/pipeline";
import {
  colleagueOf,
  createLateBoundHolder,
  createTestEnvelopeCipher,
  storedEvents,
  updateRows,
  userOfNewTenant,
} from "@cosmicdrift/kumiko-testing/helpers";
import {
  type Account,
  type AccountOptions,
  PASSWORD,
  postAnonymously,
  storedAccount,
} from "../../__tests__/account-stage.ts";
import { createAuthEmailPasswordFeature } from "../../auth-email-password/feature.ts";
import { AuthErrors, AuthHandlers } from "../../auth-email-password/web/constants.ts";
import { SessionHandlers } from "../../sessions/constants.ts";
import { userSessionTable } from "../../sessions/schema/user-session.ts";
import { createSessionCallbacks, type SessionCallbacks } from "../../sessions/session-callbacks.ts";
import {
  SESSION_REVOKED_EVENT_QN,
  sessionRevokedSchema,
} from "../../sessions/session-revoked-event.ts";
import { sessionCallbacksFromLateBound, withMintedSession } from "../../sessions/testing.ts";
import { USER_STATUS, userTable } from "../../user/index.ts";
import { updateUserViaEventStore } from "../../user/testing.ts";
import { backfillUserLifecycleEvents, updateUserLifecycle } from "../lib/update-user-lifecycle.ts";
import { UserDataRightsHandlers } from "../web/constants.ts";
import { dataRightsSuite, inDays, newTenantId } from "./data-rights-stage.ts";

const { restrictAccount: RESTRICT, liftRestriction: LIFT } = UserDataRightsHandlers;
const { Active, Restricted, DeletionRequested, Deleted } = USER_STATUS;

const callbacks = createLateBoundHolder<SessionCallbacks>("session-callbacks");
const { stack, rowOf, statusOf } = dataRightsSuite({
  features: [createAuthEmailPasswordFeature()],
  extraContext: {
    configEncryption: createTestEnvelopeCipher(randomBytes(32).toString("base64")),
  },
  authConfig: {
    ...sessionCallbacksFromLateBound(callbacks).asAuthConfig(),
    membershipQuery: "tenant:query:memberships",
    loginHandler: AuthHandlers.login,
  },
});
beforeAll(async () => {
  callbacks.set(createSessionCallbacks({ db: stack.db }));
  await createProjectionStateTable(stack.db);
});

async function account(status: string = Active, options: AccountOptions = {}): Promise<Account> {
  const alice = await storedAccount(stack, { roles: ["Member"], ...options });
  if (status !== Active) await updateUserViaEventStore(stack.db, alice.id, { status });
  return alice;
}
const signedIn = (user: SessionUser) =>
  withMintedSession((...session) => callbacks.get().sessionCreator(...session), user);
const write = async (command: string, payload: object, as: SessionUser) =>
  stack.http.writeOk(command, payload, await signedIn(as));
const refusal = async (command: string, payload: object, as: SessionUser) => {
  const { httpStatus, details } = await stack.http.writeErr(command, payload, await signedIn(as));
  return { httpStatus, details };
};
const login = ({ email }: Account, password = PASSWORD) =>
  postAnonymously(stack, "/api/auth/login", { email, password });
const sessionsOf = async ({ id: userId }: Account) => {
  const sessions = await selectMany<{ id: string; revokedAt: unknown }>(
    stack.db,
    userSessionTable,
    { userId },
  );
  return sessions.map(({ id, revokedAt }) => ({ id, revoked: revokedAt !== null }));
};

type Actor = (alice: Account) => SessionUser;
const tenantAdmin: Actor = (alice) => colleagueOf(alice, ["Admin"]);
const systemAdmin: Actor = (alice) => colleagueOf(alice, ["SystemAdmin"]);
const foreignSystemAdmin: Actor = () => userOfNewTenant(["SystemAdmin"]);

describe("who may do it for another user", () => {
  const alone = () => ({});
  const inTwoTenants = () => ({ tenants: [newTenantId(), newTenantId()] });
  const asTenantAdmin = () => ({ roles: ["TenantAdmin"] });
  const asSystemAdmin = () => ({ globalRoles: ["SystemAdmin"] });
  const foreignAdmin: Actor = () => userOfNewTenant(["Admin"]);

  // The status is global, so only these checks stand between a tenant and foreign accounts.
  test.each([
    ["another tenant's admin", foreignAdmin, alone, "target_user_not_in_admin_tenant"],
    ["an admin of one of two tenants", tenantAdmin, inTwoTenants, "target_user_in_other_tenants"],
    ["an admin, for a TenantAdmin", tenantAdmin, asTenantAdmin, "target_user_outranks_actor"],
    ["an admin, for a SystemAdmin", tenantAdmin, asSystemAdmin, "target_user_outranks_actor"],
  ])("not %s", async (_case, actor, options, reason) => {
    for (const [command, status] of [
      [RESTRICT, Active],
      [LIFT, Restricted],
    ] as const) {
      const alice = await account(status, options());
      const refused = await refusal(command, { userId: alice.id }, actor(alice));
      expect(refused).toMatchObject({ httpStatus: 403, details: { reason } });
      expect(await statusOf(alice)).toBe(status);
    }
  });

  test("not a member", async () => {
    const alice = await account();
    const refused = await refusal(RESTRICT, { userId: alice.id }, colleagueOf(alice, ["Member"]));
    const details = { reason: "admin_required_for_other_user" };
    expect(refused).toMatchObject({ httpStatus: 403, details });
    expect(await statusOf(alice)).toBe(Active);
  });

  test.each([
    ["the admin of the only tenant", tenantAdmin, alone],
    ["a SystemAdmin, for a user of two tenants", systemAdmin, inTwoTenants],
    ["a SystemAdmin of another tenant", foreignSystemAdmin, alone],
  ])("%s: restricting ends every session, lifting works", async (_case, actor, options) => {
    const alice = await account(Active, options());
    expect((await login(alice)).status).toBe(200);
    const [session] = await sessionsOf(alice);
    expect(session).toMatchObject({ revoked: false });
    const payload = { userId: alice.id };
    expect(await write(RESTRICT, payload, actor(alice))).toMatchObject({ status: Restricted });
    expect(await statusOf(alice)).toBe(Restricted);
    expect(await sessionsOf(alice)).toEqual([{ id: String(session?.id), revoked: true }]);
    expect(await write(LIFT, payload, actor(alice))).toMatchObject({ status: Active });
    expect(await statusOf(alice)).toBe(Active);
  });
});

describe("from which status", () => {
  test("members restrict themselves, which ends all their sessions", async () => {
    const alice = await account();
    expect((await login(alice)).status).toBe(200);
    expect((await sessionsOf(alice)).map(({ revoked }) => revoked)).toEqual([false]);
    const restricted = { userId: alice.id, status: Restricted };
    expect(await write(RESTRICT, {}, alice)).toMatchObject(restricted);
    expect(await statusOf(alice)).toBe(Restricted);
    // The one of the login and the one the command was sent with.
    expect((await sessionsOf(alice)).map(({ revoked }) => revoked)).toEqual([true, true]);
  });

  test.each([
    [RESTRICT, Restricted, "already_restricted"],
    [RESTRICT, DeletionRequested, "user_not_in_active_state"],
    [LIFT, Active, "not_restricted"],
    [LIFT, DeletionRequested, "not_restricted"],
  ])("%s is refused when %s", async (command, status, reason) => {
    const alice = await account(status);
    const refused = await refusal(command, { userId: alice.id }, tenantAdmin(alice));
    expect(refused).toMatchObject({ httpStatus: 422, details: { reason } });
    expect(await statusOf(alice)).toBe(status);
  });
  test("members with a pending deletion cannot restrict themselves", async () => {
    const refused = await refusal(RESTRICT, {}, await account(DeletionRequested));
    expect(refused).toMatchObject({ details: { reason: "user_not_in_active_state" } });
  });
});

describe("a deletion an admin asks for", () => {
  test("signs the member out at once and leaves the account cancellable", async () => {
    const alice = await account();
    const session = await signedIn(alice);

    await write(
      UserDataRightsHandlers.requestDeletionForUser,
      { userId: alice.id },
      tenantAdmin(alice),
    );

    expect((await sessionsOf(alice)).map(({ revoked }) => revoked)).toEqual([true]);
    const rejected = await stack.http.write(UserDataRightsHandlers.cancelDeletion, {}, session);
    expect(rejected.status).toBe(401);
    expect(await statusOf(alice)).toBe(DeletionRequested);
  });

  test("unlike the member's own request, which they cancel signed in", async () => {
    const alice = await account();
    await write(UserDataRightsHandlers.requestDeletion, {}, alice);
    expect((await sessionsOf(alice)).map(({ revoked }) => revoked)).toEqual([false]);
  });
});

describe("signing in", () => {
  test("works when active", async () => {
    expect((await login(await account())).status).toBe(200);
  });

  // Only who knows the password may learn that the account is restricted; a deleted one looks
  // like an unknown one.
  test.each([
    [Restricted, PASSWORD, AuthErrors.accountRestricted],
    [Restricted, "wrong-password-here", AuthErrors.invalidCredentials],
    [DeletionRequested, PASSWORD, AuthErrors.invalidCredentials],
    [Deleted, PASSWORD, AuthErrors.invalidCredentials],
  ])("when %s with %s: %s", async (status, password, reason) => {
    const response = await login(await account(status), password);
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ error: { details: { reason } } });
  });
});

// The caller's tenant has nothing to do with the tenants of the sessions.
test.each([0, 2])("an operator ends all %d sessions of a user in one event", async (logins) => {
  const alice = await account();
  for (let index = 0; index < logins; index += 1) {
    expect((await login(alice)).status).toBe(200);
  }
  const live = await sessionsOf(alice);
  expect(live.map(({ revoked }) => revoked)).toEqual(Array.from({ length: logins }, () => false));
  const { id: userId } = alice;
  const revoked = await write(SessionHandlers.revokeAllForUser, { userId }, systemAdmin(alice));
  expect(revoked).toMatchObject({ userId, count: logins });
  expect(await sessionsOf(alice)).toEqual(live.map(({ id }) => ({ id, revoked: true })));

  const events = await storedEvents(stack.db, { type: SESSION_REVOKED_EVENT_QN });
  const reported = events.map(({ payload }) => sessionRevokedSchema.parse(payload));
  const expected = [{ userId, sessionIds: live.map(({ id }) => id).sort() }];
  expect(
    reported.map(({ sessionIds, userId: user }) => ({
      userId: user,
      sessionIds: [...sessionIds].sort(),
    })),
  ).toEqual(logins ? expected : []);
});

describe("rebuilding the users from their events", () => {
  const rebuild = () =>
    rebuildProjection("user:projection:user-entity", { db: stack.db, registry: stack.registry });
  const restrictWithoutEvent = ({ id }: Account) =>
    updateRows(
      stack.db,
      userTable,
      { status: Restricted },
      { id },
      {
        projectionOnly: "reproduces the legacy state: a status written to the row without an event",
      },
    );

  test("keeps a restriction made in another tenant than the user's events", async () => {
    const alice = await account();
    const events = await selectMany<{ tenantId: TenantId }>(stack.db, eventsTable, {
      aggregateId: alice.id,
    });
    expect(events.map(({ tenantId }) => tenantId)).toEqual([SYSTEM_TENANT_ID]);
    expect(alice.tenantId).not.toBe(SYSTEM_TENANT_ID);
    await write(RESTRICT, {}, alice);
    await rebuild();
    expect(await statusOf(alice)).toBe(Restricted);
  });

  test("keeps the end of the grace period to the millisecond", async () => {
    const alice = await account();
    const due = { status: DeletionRequested, gracePeriodEnd: inDays(1) };
    await updateUserLifecycle(stack.db, alice.id, due);
    await rebuild();
    const { status, gracePeriodEnd } = await rowOf(alice);
    expect(status).toBe(DeletionRequested);
    expect(gracePeriodEnd).toBe(due.gracePeriodEnd.toString());
  });

  test("loses a status without an event, unless it was backfilled before", async () => {
    const alice = await account();
    await restrictWithoutEvent(alice);
    await rebuild();
    expect(await statusOf(alice)).toBe(Active);

    await restrictWithoutEvent(alice);
    expect(await backfillUserLifecycleEvents(stack.db)).toMatchObject({
      backfilled: 1,
      failed: [],
    });
    await rebuild();
    expect(await statusOf(alice)).toBe(Restricted);
  });

  // The failed one is gone after a rebuild, so the report is what an operator has to act on first.
  test("a user whose events are archived is reported and does not stop the others", async () => {
    const [broken, healthy] = [await account(), await account()];
    await restrictWithoutEvent(broken);
    await restrictWithoutEvent(healthy);
    await archiveStream(stack.db, {
      tenantId: SYSTEM_TENANT_ID,
      aggregateId: broken.id,
      aggregateType: "user",
      archivedBy: "test-corruption",
    });
    const report = await backfillUserLifecycleEvents(stack.db);
    expect(report).toMatchObject({ backfilled: 1, failed: [{ id: broken.id }] });
    await rebuild();
    const users = await selectMany<{ id: string; status: string }>(stack.db, userTable, {});
    expect(users.map(({ id, status }) => ({ id, status }))).toEqual([
      { id: healthy.id, status: Restricted },
    ]);
  });
});

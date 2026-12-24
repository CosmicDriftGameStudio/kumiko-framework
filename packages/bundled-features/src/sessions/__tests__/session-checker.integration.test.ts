import { describe, expect, test } from "bun:test";
import { deleteMany, selectMany, updateMany } from "@cosmicdrift/kumiko-framework/db";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { deleteMembershipViaEventStore } from "../../tenant/testing.ts";
import { TenantQueries } from "../../tenant/web/constants.ts";
import { USER_STATUS } from "../../user/schema/user.ts";
import { softDeleteUserViaEventStore } from "../../user/testing.ts";
import { LAST_SEEN_REFRESH_MS, SessionHandlers } from "../constants.ts";
import { userSessionTable } from "../schema/user-session.ts";
import { type Member, type SessionRow, sessionsSuite, TENANT } from "./test-helpers.ts";

const { stack, h, callbacks, signUp, whoAmI, logout, ...app } = sessionsSuite();

const patchSession = (sid: string, changes: Record<string, unknown>) =>
  updateMany(stack.db, userSessionTable, changes, { id: sid });

test("login stores one live session row whose id is the jti of the token", async () => {
  const { sid } = await signUp();
  const rows = await selectMany<SessionRow>(stack.db, userSessionTable);
  const members = rows.filter((row) => row.userId !== TestUsers.systemAdmin.id);
  expect(members).toMatchObject([{ id: sid, revokedAt: null }]);
});

// The user is signed in while active and the state changes afterwards: login itself would refuse.
describe("a token that worked is refused with the reason once its", () => {
  test.each<[state: string, outcome: string, change: (member: Member) => Promise<unknown>]>([
    // As after a forged sid or a cleanup run, told apart from "revoked" in the logs.
    [
      "session row is gone",
      "401 missing",
      ({ sid }) => deleteMany(stack.db, userSessionTable, { id: sid }),
    ],
    [
      "session row expired",
      "401 expired",
      ({ sid }) => patchSession(sid, { expiresAt: Temporal.Instant.from("2020-01-01T00:00:00Z") }),
    ],
    [
      "session was revoked by its owner",
      "401 revoked",
      ({ token, sid }) => app.writeData(token, SessionHandlers.revoke, { id: sid }),
    ],
    [
      "user is restricted",
      "401 blocked",
      ({ userId }) => h.setUserStatus(userId, USER_STATUS.Restricted),
    ],
    [
      "user is deleted",
      "401 blocked",
      ({ userId }) => h.setUserStatus(userId, USER_STATUS.Deleted),
    ],
    [
      "user is soft-deleted although the status still reads active",
      "401 blocked",
      ({ userId }) => softDeleteUserViaEventStore(stack.db, userId),
    ],
    [
      "membership is gone",
      "401 not_a_member",
      ({ userId }) => deleteMembershipViaEventStore(stack.db, { userId, tenantId: TENANT }),
    ],
  ])("%s → %s", async (_state, outcome, change) => {
    const member = await signUp();
    expect(await whoAmI(member.token)).toBe("200");
    await change(member);
    expect(await whoAmI(member.token)).toBe(outcome);
  });
});

test("a requested deletion keeps the session live during the grace period", async () => {
  const { userId, token } = await signUp();
  await h.setUserStatus(userId, USER_STATUS.DeletionRequested);
  expect(await whoAmI(token)).toBe("200");
});

test("logout stamps the row, then the API and GET /auth/session refuse the token", async () => {
  const { userId, token, sid } = await signUp();
  const live = await app.getSession(token);
  expect(live.status).toBe(200);
  expect(await live.json()).toMatchObject({ user: { id: userId } });

  expect(await logout(token)).toBe("200");

  expect((await app.sessionRow(sid)).revokedAt).not.toBeNull();
  expect(await whoAmI(token)).toBe("401 revoked");
  expect((await app.getSession(token)).status).toBe(401);
});

// Any other answer would make the checker an existence oracle for other users' sessions.
test("another user's live sid is refused exactly like a missing one", async () => {
  const alice = await signUp();
  const bob = await signUp();
  const { sessionChecker } = callbacks.get();
  expect(await sessionChecker(bob.sid, alice.userId)).toBe("missing");
  expect(await sessionChecker(bob.sid, bob.userId)).toEqual({ status: "live", roles: ["User"] });

  const aliceOnBobsSid = { id: alice.userId, tenantId: TENANT, roles: ["User"], sid: bob.sid };
  expect(await whoAmI(await stack.jwt.sign(aliceOnBobsSid))).toBe("401 missing");
  expect(await whoAmI(bob.token)).toBe("200");
});

test("a role change in the database counts for the next request of an issued token", async () => {
  const { userId, token } = await signUp(["User"]);
  expect(await app.queryOutcome(token, TenantQueries.invitations)).toBe("403 access_denied");
  // The handler would revoke the session and hide the effect.
  await h.setMembershipRolesWithoutRevoke(userId, ["Admin"]);
  const query = { type: TenantQueries.invitations, payload: {} };
  const answer = await h.authedPost("/api/query", token, query);
  expect(answer.status).toBe(200);
  expect(await answer.json()).toEqual({ data: [] });
});

describe("lastSeenAt is refreshed at most once per LAST_SEEN_REFRESH_MS", () => {
  const ago = (milliseconds: number) => Temporal.Now.instant().subtract({ milliseconds });
  const lastSeenMs = async (sid: string) =>
    (await app.sessionRow(sid)).lastSeenAt?.epochMilliseconds ?? null;
  const expectSeenJustNow = async (sid: string) => {
    const drift = ago(0).epochMilliseconds - ((await lastSeenMs(sid)) ?? 0);
    expect(Math.abs(drift)).toBeLessThan(10_000);
  };

  test("a new session starts with the time of its login", async () => {
    await expectSeenJustNow((await signUp()).sid);
  });

  test.each<[value: string, lastSeenAt: () => Temporal.Instant | null]>([
    ["null", () => null],
    ["a value older than the interval", () => ago(LAST_SEEN_REFRESH_MS + 1_000)],
  ])("%s is replaced by the time of the check", async (_value, lastSeenAt) => {
    const { userId, sid } = await signUp();
    const stale = lastSeenAt();
    await patchSession(sid, { lastSeenAt: stale });
    expect(await lastSeenMs(sid)).toBe(stale?.epochMilliseconds ?? null);
    await callbacks.get().sessionChecker(sid, userId);
    await expectSeenJustNow(sid);
  });

  test("a younger value stays", async () => {
    const { userId, sid } = await signUp();
    const recent = ago(1_000);
    await patchSession(sid, { lastSeenAt: recent });
    await callbacks.get().sessionChecker(sid, userId);
    expect(await lastSeenMs(sid)).toBe(recent.epochMilliseconds);
  });
});

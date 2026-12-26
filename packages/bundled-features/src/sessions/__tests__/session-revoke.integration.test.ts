import { beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { asRawClient } from "@cosmicdrift/kumiko-framework/db";
import { type Registry, tenantChannel } from "@cosmicdrift/kumiko-framework/engine";
import { AuthHandlers } from "../../auth-email-password/web/constants.ts";
import { revokeAllUserCredentials } from "../../auth-foundation/credential-revoker.ts";
import type { CredentialRevoker } from "../../auth-foundation/types.ts";
import { credentialsChangedSince } from "../../shared/index.ts";
import { UserHandlers } from "../../user/index.ts";
import { SessionHandlers, USER_SESSION_SOURCE } from "../constants.ts";
import { PASSWORD, sessionsSuite, TENANT } from "./test-helpers.ts";

const UNKNOWN_SID = "00000000-0000-4000-8000-0000deadbeef";

const { stack, callbacks, signUp, signInAgain, whoAmI, writeOutcome, revocations, ...app } =
  sessionsSuite({ dbPoolMax: 10 });

const revokedAtOf = async (sid: string) => (await app.sessionRow(sid)).revokedAt?.toString();

let sourceFrames: string[] = [];
beforeAll(() => {
  stack.sseBroker.addClient(
    tenantChannel(TENANT),
    (event) => {
      if (event.type === "source.changed") sourceFrames.push(String(event.data["aggregateType"]));
    },
    () => {},
  );
});
beforeEach(() => {
  sourceFrames = [];
});

describe("revoke", () => {
  test("ends the session, announces it once, and a second revoke changes nothing", async () => {
    const first = await signUp();
    const second = await signInAgain(first, "OtherBrowser/1.0");
    sourceFrames = [];
    const announced = [{ userId: first.userId, sessionIds: [first.sid] }];

    expect(await writeOutcome(first.token, SessionHandlers.revoke, { id: first.sid })).toBe("200");
    const revokedAt = await revokedAtOf(first.sid);
    expect(revokedAt).toBeDefined();
    expect(await whoAmI(first.token)).toBe("401 revoked");
    expect(await revocations()).toEqual(announced);
    expect(sourceFrames).toEqual([USER_SESSION_SOURCE]);

    expect(await writeOutcome(second.token, SessionHandlers.revoke, { id: first.sid })).toBe(
      "422 session_already_revoked",
    );
    expect(await revokedAtOf(first.sid)).toBe(revokedAt);
    expect(await revocations()).toEqual(announced);
    expect(sourceFrames).toEqual([USER_SESSION_SOURCE]);
  });

  test("ends every sign-in of the same browser and address, but not the caller's own", async () => {
    const current = await signUp();
    const older = await signInAgain(current, "Laptop/1.0");
    const newer = await signInAgain(current, "Laptop/1.0");
    const own = await signInAgain(current, "Laptop/1.0");
    const phone = await signInAgain(current, "Phone/1.0");

    expect(await writeOutcome(own.token, SessionHandlers.revoke, { id: older.sid })).toBe("200");
    expect(await whoAmI(older.token)).toBe("401 revoked");
    expect(await whoAmI(newer.token)).toBe("401 revoked");
    expect(await whoAmI(own.token)).toBe("200");
    expect(await whoAmI(phone.token)).toBe("200");
  });

  test("onlyThisSession leaves the other sign-ins of that browser alone", async () => {
    const current = await signUp();
    const older = await signInAgain(current, "Laptop/1.0");
    const newer = await signInAgain(current, "Laptop/1.0");
    const payload = { id: older.sid, onlyThisSession: true };

    expect(await writeOutcome(current.token, SessionHandlers.revoke, payload)).toBe("200");
    expect(await whoAmI(older.token)).toBe("401 revoked");
    expect(await whoAmI(newer.token)).toBe("200");
  });

  test("another user's session and an unknown one get the same ownership_denied", async () => {
    const alice = await signUp();
    const mallory = await signUp();
    for (const id of [alice.sid, UNKNOWN_SID]) {
      expect(await writeOutcome(mallory.token, SessionHandlers.revoke, { id })).toBe(
        "422 ownership_denied",
      );
    }
    expect(await whoAmI(alice.token)).toBe("200");
  });

  // Losers of the race get 401 from the middleware or 422 from the handler; both are right.
  test("revokes and logouts racing for one session converge on one timestamp", async () => {
    const user = await signUp();
    const { token, sid } = user;
    const racers = Array.from({ length: 8 }, () => [
      app.h.authedPost("/api/write", token, { type: SessionHandlers.revoke, payload: { id: sid } }),
      app.h.authedPost("/api/auth/logout", token),
    ]);
    for (const { status } of await Promise.all(racers.flat())) expect(status).toBeLessThan(500);

    const revokedAt = await revokedAtOf(sid);
    expect(revokedAt).toBeDefined();
    const fresh = await signInAgain(user);
    expect(await writeOutcome(fresh.token, SessionHandlers.revoke, { id: sid })).toBe(
      "422 session_already_revoked",
    );
    expect(await revokedAtOf(sid)).toBe(revokedAt);
    expect(await whoAmI(token)).toBe("401 revoked");
  });
});

describe("revoke all others", () => {
  const revokeOthers = (token: string) =>
    app.writeData<{ count: number }>(token, SessionHandlers.revokeAllOthers);

  test("ends every session but the caller's and announces them in one event", async () => {
    const first = await signUp();
    const caller = await signInAgain(first);
    const third = await signInAgain(first);
    sourceFrames = [];

    expect(await revokeOthers(caller.token)).toEqual({ count: 2 });

    expect(await whoAmI(caller.token)).toBe("200");
    expect(await whoAmI(first.token)).toBe("401 revoked");
    expect(await whoAmI(third.token)).toBe("401 revoked");
    const sessionIds = [first.sid, third.sid].sort();
    expect(await revocations()).toEqual([
      { userId: caller.userId, sessionIds, keptSessionId: caller.sid },
    ]);
    expect(sourceFrames).toEqual([USER_SESSION_SOURCE]);
  });

  test("announces nothing without another session", async () => {
    const { token } = await signUp();
    expect(await revokeOthers(token)).toEqual({ count: 0 });
    expect(await revocations()).toEqual([]);
  });

  test("a token without sid never reaches the handler", async () => {
    const { userId: id } = await signUp();
    const sidless = await stack.jwt.sign({ id, tenantId: TENANT, roles: ["User"] });
    expect(await writeOutcome(sidless, SessionHandlers.revokeAllOthers)).toBe("401 no_sid");
  });
});

describe("a change of the user", () => {
  test("a new password ends every session, the caller's too, and is good for a login", async () => {
    const first = await signUp();
    const caller = await signInAgain(first);
    const third = await signInAgain(first);
    const tokens = [first.token, caller.token, third.token];
    for (const token of tokens) expect(await whoAmI(token)).toBe("200");

    const newPassword = "second-password-long";
    const passwords = { oldPassword: PASSWORD, newPassword };
    expect(await writeOutcome(caller.token, AuthHandlers.changePassword, passwords)).toBe("200");

    expect(await app.sessionsOf(first.userId)).toHaveLength(3);
    expect(await app.liveSidsOf(first.userId)).toEqual([]);
    for (const token of tokens) expect(await whoAmI(token)).toBe("401 revoked");
    await app.h.login(first.email, newPassword);
  });

  test("creating the user with a password marks no credentials as changed", async () => {
    const beganAtMs = Date.now();
    const { userId } = await app.h.seedUser(`created-${beganAtMs}@example.com`, PASSWORD);
    expect(await credentialsChangedSince(stack.redis.redis, userId, beganAtMs)).toBe(false);
  });

  test("editing another field ends none", async () => {
    const { userId, token, sid } = await signUp();
    expect(await app.liveSidsOf(userId)).toEqual([sid]);

    const { version } = await app.queryData<{ version: number }>(token, "user:query:user:me");
    const update = { id: userId, version, changes: { displayName: "New Name" } };
    expect(await writeOutcome(token, UserHandlers.update, update)).toBe("200");

    expect(await app.liveSidsOf(userId)).toEqual([sid]);
    expect(await whoAmI(token)).toBe("200");
  });
});

// If only the revoke stuck, a retried logout would find no live row and announce nothing, and the
// event stream of that session would stay open.
describe("a revoke and its event commit together", () => {
  const USER_ID = "00000000-0000-4000-8000-0000000000a1";
  const SID = "00000000-0000-4000-8000-000000000001";
  const OTHER_SID = "00000000-0000-4000-8000-000000000002";
  const liveSids = async () => (await app.liveSidsOf(USER_ID)).sort();

  beforeEach(() =>
    app.seedSessions([
      { id: SID, userId: USER_ID },
      { id: OTHER_SID, userId: USER_ID },
    ]),
  );

  async function withRejectingEventAppend(run: () => Promise<void>): Promise<void> {
    const raw = asRawClient(stack.db);
    await raw.unsafe(`
      CREATE OR REPLACE FUNCTION session_revoker_test_reject() RETURNS trigger AS $$
      BEGIN RAISE EXCEPTION 'event append rejected'; END $$ LANGUAGE plpgsql
    `);
    await raw.unsafe(`
      CREATE TRIGGER session_revoker_test_reject BEFORE INSERT ON kumiko_events
      FOR EACH ROW EXECUTE FUNCTION session_revoker_test_reject()
    `);
    try {
      await run();
    } finally {
      await raw.unsafe("DROP TRIGGER session_revoker_test_reject ON kumiko_events");
      await raw.unsafe("DROP FUNCTION session_revoker_test_reject()");
    }
  }

  /** The app's registry, whose own session revoker runs before `revoker`. */
  const registryWith = (revoker: CredentialRevoker): Registry => ({
    ...stack.registry,
    getExtensionUsages: (extensionName) => [
      ...stack.registry.getExtensionUsages(extensionName),
      { extensionName, entityName: "added", featureName: "test", options: revoker },
    ],
  });
  const revokeAll = (options: { keepSessionId?: string }, registry: Registry = stack.registry) =>
    revokeAllUserCredentials(registry, stack.db, USER_ID, options);

  test.each<[what: string, stillLive: string[], revoke: () => Promise<void>]>([
    ["one session", [OTHER_SID], () => callbacks.get().sessionRevoker(SID)],
    ["all credentials", [], () => revokeAll({})],
    ["all credentials but one session", [SID], () => revokeAll({ keepSessionId: SID })],
  ])("%s: after a failed append a retry still does both", async (_what, stillLive, revoke) => {
    await withRejectingEventAppend(async () => {
      await expect(revoke()).rejects.toThrow("event append rejected");
    });
    expect(await liveSids()).toEqual([SID, OTHER_SID]);
    expect(await revocations()).toEqual([]);

    await revoke();

    expect(await liveSids()).toEqual(stillLive);
    const sessionIds = [SID, OTHER_SID].filter((sid) => !stillLive.includes(sid));
    expect(await revocations()).toMatchObject([{ userId: USER_ID, sessionIds }]);
  });

  test("a later revoker that throws rolls the session revoke back", async () => {
    const failing = registryWith({
      revokeAllForUser: async () => {
        throw new Error("second revoker failed");
      },
    });
    await expect(revokeAll({}, failing)).rejects.toThrow("second revoker failed");
    expect(await liveSids()).toEqual([SID, OTHER_SID]);
    expect(await revocations()).toEqual([]);
  });

  test("a revoker sees the change marked, so a grant it misses is refused later", async () => {
    const { redis } = stack.redis;
    const beganAtMs = Date.now();
    const marked: boolean[] = [];
    const observing = registryWith({
      revokeAllForUser: async (_runner, userId) => {
        marked.push(await credentialsChangedSince(redis, userId, beganAtMs));
        return 0;
      },
    });
    await revokeAllUserCredentials(observing, stack.db, USER_ID, { redis });
    expect(marked).toEqual([true]);
  });
});

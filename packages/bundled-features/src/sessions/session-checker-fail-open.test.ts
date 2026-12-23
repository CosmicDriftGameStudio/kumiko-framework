import { describe, expect, spyOn, test } from "bun:test";
import type { DbConnection } from "@cosmicdrift/kumiko-framework/db";
import * as bunDb from "@cosmicdrift/kumiko-framework/db";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { tenantMembershipsTable } from "../tenant/membership-table.ts";
import { USER_STATUS, userTable } from "../user/schema/user.ts";
import { userSessionTable } from "./schema/user-session.ts";
import { createSessionCallbacks } from "./session-callbacks.ts";

// Unit-only: the fail-closed-on-throw branch cannot be provoked through real
// Postgres without faking infrastructure failure. Integration tests forbid
// mocks, so this lives next to the source as a plain *.test.ts.
// resolveLiveTenantRoles reads user and membership in parallel, so every spy
// that expects an answer must serve both tables.

type FetchOne = typeof bunDb.fetchOne;

const sid = "00000000-0000-4000-8000-00000000sid1";
const userId = "00000000-0000-4000-8000-00000000user";
const tenantId = "00000000-0000-4000-8000-000000tenant";

const farFutureMs = () => Temporal.Now.instant().add({ hours: 1 }).epochMilliseconds;

function sessionRow() {
  return { userId, tenantId, revokedAt: null, expiresAt: { epochMilliseconds: farFutureMs() } };
}

const activeUser = { status: USER_STATUS.Active, isDeleted: false, roles: null };
const supportUser = { ...activeUser, roles: JSON.stringify(["Support"]) };
const userMembership = { roles: JSON.stringify(["User"]) };

// Per table: the row to answer with; an Error is thrown instead.
type Rows = { session: unknown; user: unknown; membership: unknown };

function lookupIn(rows: Rows) {
  return (table: unknown): unknown => {
    const row =
      table === userSessionTable
        ? rows.session
        : table === userTable
          ? rows.user
          : table === tenantMembershipsTable
            ? rows.membership
            : new Error("unexpected table in sessionChecker spy");
    if (row instanceof Error) throw row;
    return row;
  };
}

function spyFetchOne(lookup: (table: unknown) => unknown) {
  return spyOn(bunDb, "fetchOne").mockImplementation((async (_db: unknown, table: unknown) =>
    lookup(table)) as FetchOne);
}

function sessionChecker() {
  return createSessionCallbacks({ db: {} as DbConnection }).sessionChecker(sid, userId);
}

async function checkWith(rows: Partial<Rows>) {
  const spy = spyFetchOne(
    lookupIn({ session: sessionRow(), user: activeUser, membership: { roles: null }, ...rows }),
  );
  try {
    return await sessionChecker();
  } finally {
    spy.mockRestore();
  }
}

function expectLiveWithBothRoles(result: Awaited<ReturnType<typeof sessionChecker>>) {
  if (typeof result === "string") {
    throw new Error(`expected object result, got bare string "${result}"`);
  }
  expect(result.status).toBe("live");
  expect([...result.roles].sort()).toEqual(["Support", "User"]);
}

describe("sessionChecker fail-closed on lookup errors and missing membership", () => {
  test("read_users THROW → rejects (not live with frozen JWT roles)", async () => {
    const originalFetchOne = bunDb.fetchOne;

    await expect(checkWith({ user: new Error("simulated pool exhaustion") })).rejects.toThrow(
      "simulated pool exhaustion",
    );

    // Sanity: restore must put the real export back (guards against spy leak).
    expect(bunDb.fetchOne).toBe(originalFetchOne);
  });

  test("read_users row hard-gone (not soft-deleted) → live (unknown principal keeps JWT roles)", async () => {
    expect(await checkWith({ user: undefined })).toBe("live");
  });

  test("control: Restricted user without throw → blocked (spy must hit userTable)", async () => {
    // Pins that the spy really serves the user row, so the other tests exercise
    // the paths they claim to.
    const user = { ...activeUser, status: USER_STATUS.Restricted };

    expect(await checkWith({ user })).toBe("blocked");
  });

  test("membership lookup THROW → rejects (not live)", async () => {
    const membership = new Error("simulated pool exhaustion");

    await expect(checkWith({ membership })).rejects.toThrow("simulated pool exhaustion");
  });

  test("active user without membership in the session's tenant → not_a_member", async () => {
    expect(await checkWith({ membership: undefined })).toBe("not_a_member");
  });
});

describe("sessionChecker lastSeenAt refresh stays fail-open", () => {
  test("updateMany THROW on refresh → live with roles (not 500)", async () => {
    const originalUpdateMany = bunDb.updateMany;
    const updateSpy = spyOn(bunDb, "updateMany").mockImplementation(async () => {
      throw new Error("simulated write failure");
    });

    try {
      const result = await checkWith({
        session: { ...sessionRow(), lastSeenAt: null },
        user: supportUser,
        membership: userMembership,
      });
      expectLiveWithBothRoles(result);
      expect(updateSpy).toHaveBeenCalledTimes(1);
    } finally {
      updateSpy.mockRestore();
      expect(bunDb.updateMany).toBe(originalUpdateMany);
    }
  });
});

describe("sessionChecker role re-derivation", () => {
  test("live session composes global + tenant-membership roles fresh from the DB", async () => {
    expectLiveWithBothRoles(await checkWith({ user: supportUser, membership: userMembership }));
  });
});

describe("sessionChecker lookup overlap", () => {
  type Outcome = "ok" | "null" | "throw";

  // lastSeenAt is current, so no refresh write happens.
  function rowsFor(user: Outcome, membership: Outcome): Rows {
    return {
      session: {
        ...sessionRow(),
        lastSeenAt: { epochMilliseconds: Temporal.Now.instant().epochMilliseconds },
      },
      user: { ok: supportUser, null: undefined, throw: new Error("user lookup failed") }[user],
      membership: {
        ok: userMembership,
        null: undefined,
        throw: new Error("membership lookup failed"),
      }[membership],
    };
  }

  test("user and membership lookups start together after the session read", async () => {
    const lookup = lookupIn(rowsFor("ok", "ok"));
    const started: unknown[] = [];
    const releases = new Map<unknown, () => void>();

    const spy = spyOn(bunDb, "fetchOne").mockImplementation(((_db: unknown, table: unknown) => {
      started.push(table);
      return new Promise((resolve) => {
        releases.set(table, () => resolve(lookup(table)));
      });
    }) as FetchOne);

    try {
      const pending = sessionChecker();
      expect(started).toEqual([userSessionTable]);

      releases.get(userSessionTable)?.();
      await Bun.sleep(0);
      expect(started).toHaveLength(3);
      expect(started).toContain(userTable);
      expect(started).toContain(tenantMembershipsTable);

      releases.get(tenantMembershipsTable)?.();
      releases.get(userTable)?.();
      expectLiveWithBothRoles(await pending);
    } finally {
      spy.mockRestore();
    }
  });

  test.each<[Outcome, Outcome, "rejects" | "live" | "not_a_member" | "live with roles"]>([
    ["ok", "ok", "live with roles"],
    ["ok", "null", "not_a_member"],
    ["ok", "throw", "rejects"],
    // An unknown principal is live, whatever the membership says.
    ["null", "ok", "live"],
    ["null", "null", "live"],
    ["null", "throw", "rejects"],
    ["throw", "ok", "rejects"],
    ["throw", "null", "rejects"],
    ["throw", "throw", "rejects"],
  ])("user=%s membership=%s → %s", async (user, membership, expected) => {
    const pending = checkWith(rowsFor(user, membership));

    if (expected === "rejects") {
      await expect(pending).rejects.toThrow("lookup failed");
    } else if (expected === "live with roles") {
      expectLiveWithBothRoles(await pending);
    } else {
      expect(await pending).toBe(expected);
    }
  });

  async function expectNoUnhandledRejection(
    lookup: (table: unknown) => unknown,
    assertion: (pending: ReturnType<typeof sessionChecker>) => Promise<void>,
  ) {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on("unhandledRejection", onUnhandled);
    const spy = spyFetchOne(lookup);
    try {
      await assertion(sessionChecker());
      await Bun.sleep(5);
      expect(unhandled).toEqual([]);
    } finally {
      spy.mockRestore();
      process.off("unhandledRejection", onUnhandled);
    }
  }

  test("session miss rejects as missing even when parallel lookups throw, without unhandled rejection", async () => {
    const failed = new Error("parallel lookup failed");

    await expectNoUnhandledRejection(
      lookupIn({ session: undefined, user: failed, membership: failed }),
      async (pending) => expect(await pending).toBe("missing"),
    );
  });

  test("session read throw propagates and leaves the user lookup handled", async () => {
    await expectNoUnhandledRejection(
      () => {
        throw new Error("pool down");
      },
      async (pending) => expect(pending).rejects.toThrow("pool down"),
    );
  });
});

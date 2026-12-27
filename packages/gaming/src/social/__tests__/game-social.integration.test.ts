import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { createTenantDb, selectMany } from "@cosmicdrift/kumiko-framework/db";
import type { UserDataHookCtx } from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { getTemporal } from "@cosmicdrift/kumiko-framework/time";
import { createManualClock, runJob } from "@cosmicdrift/kumiko-testing/helpers";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import type { FriendPage, FriendRequest } from "../friends.ts";
import type { DecideOutcome, OwnReport, ReportOutcome, ReportPage } from "../reports.ts";
import { gameBlockTable, gameFriendshipTable } from "../table.ts";
import {
  gameBlockDeleteHook,
  gameFriendshipDeleteHook,
  gameReportDeleteHook,
  gameReportExportHook,
} from "../user-data-feature.ts";
import { createHandlerGame } from "./handler-game.ts";
import { type Call, gameFeature, social, UNKNOWN_PLAYER } from "./social-game.ts";

const instant = (iso: string) => getTemporal().Instant.from(iso);
const NOON = "2026-03-04T12:00:00Z";
const DAY_SECONDS = 86_400;
const clock = createManualClock(instant(NOON));
const game = createHandlerGame();

let stack: TestStack;
let tenantCounter = 1800;
let tenantId = testTenantId(tenantCounter);

beforeAll(async () => {
  stack = await setupTestStack({
    features: [social.feature, gameFeature, game.feature],
    extraContext: { clock },
    jobs: { consumerLane: "worker", getActiveTenantIds: async () => [tenantId] },
  });
});

afterAll(async () => {
  await stack.cleanup();
});

beforeEach(() => {
  tenantCounter += 1;
  tenantId = testTenantId(tenantCounter);
  clock.set(instant(NOON));
});

const user = (number: number) =>
  createTestUser({ id: tenantCounter * 100 + number, roles: ["User"], tenantId });
type User = ReturnType<typeof user>;
const staff = () => user(99);

async function call<Value>(request: Call, as: User): Promise<Value> {
  const data = await stack.http.writeOk<{ readonly value: Value }>(
    "test-social:write:call",
    { call: request },
    as,
  );
  return data.value;
}

const act = (kind: "askFriend" | "block" | "unblock", as: User, other: User) =>
  call<string>({ kind, userId: other.id }, as);
const list = (kind: "friends" | "incomingRequests" | "outgoingRequests", as: User) =>
  call<FriendPage>({ kind }, as);
const idsOf = ({ players }: FriendPage) => players.map(({ userId }) => userId).toSorted();
const accept = async (as: User, from: User) => {
  const { players } = await call<FriendPage<FriendRequest>>({ kind: "incomingRequests" }, as);
  const requestId = players.find(({ userId }) => userId === from.id)?.requestId ?? "";
  return call<string>({ kind: "acceptFriend", ref: { requestId } }, as);
};
const report = (as: User, target: User, subjectId?: string) =>
  call<ReportOutcome>(
    { kind: "report", userId: target.id, reason: "insult", subjectId, evidence: "rude words" },
    as,
  );
const openReports = () => call<ReportPage>({ kind: "openReports" }, staff());
const decide = (id: string) =>
  call<DecideOutcome>({ kind: "decide", id, verdict: "violation", note: "seen it" }, staff());
const rowsOf = (table: typeof gameFriendshipTable | typeof gameBlockTable) =>
  selectMany(stack.db, table, { tenantId });

const hookCtxOf = ({ id }: User): UserDataHookCtx => ({
  db: createTenantDb({ db: stack.db, tenantId, mode: "tenant" }),
  registry: stack.registry,
  tenantId,
  userId: id,
});

describe("game social: friends", () => {
  test("asking somebody who asked first makes both friends", async () => {
    const [one, two] = [user(1), user(2)];
    expect(await act("askFriend", one, two)).toBe("requested");
    expect(await act("askFriend", one, two)).toBe("already-requested");
    expect(idsOf(await list("incomingRequests", two))).toEqual([one.id]);
    expect(idsOf(await list("outgoingRequests", one))).toEqual([two.id]);

    expect(await act("askFriend", two, one)).toBe("befriended");
    expect(idsOf(await list("friends", one))).toEqual([two.id]);
    expect(idsOf(await list("friends", two))).toEqual([one.id]);
    expect(idsOf(await list("incomingRequests", two))).toEqual([]);
  });

  test("two requests at the same time become one friendship", async () => {
    const [one, two] = [user(1), user(2)];
    const outcomes = await Promise.all([act("askFriend", one, two), act("askFriend", two, one)]);
    expect(outcomes.toSorted()).toEqual(["befriended", "requested"]);
    expect(await rowsOf(gameFriendshipTable)).toHaveLength(1);
  });

  test("the number of friends is limited on both sides", async () => {
    const [one, two, three, four] = [user(1), user(2), user(3), user(4)];
    for (const other of [two, three]) {
      await act("askFriend", other, one);
      expect(await accept(one, other)).toBe("befriended");
    }
    expect(await act("askFriend", four, one)).toBe("too-many-friends");
    expect(await act("askFriend", one, four)).toBe("too-many-friends");
  });

  test("pages reach friends on both sides of the pair", async () => {
    const [low, middle, high] = [user(1), user(2), user(3)];
    for (const other of [low, high]) {
      await act("askFriend", other, middle);
      await accept(middle, other);
    }
    const first = await call<FriendPage>({ kind: "friends", limit: 1 }, middle);
    const second = await call<FriendPage>(
      { kind: "friends", limit: 1, cursor: first.nextCursor ?? "" },
      middle,
    );
    expect(idsOf({ players: [...first.players, ...second.players], nextCursor: null })).toEqual(
      [low.id, high.id].toSorted(),
    );
  });
});

describe("game social: open requests by the other player's id", () => {
  const answer = (kind: "acceptFriend" | "declineFriend" | "withdrawRequest", as: User, by: User) =>
    call<string>({ kind, ref: { userId: by.id } }, as);

  test("only the right side may answer or withdraw", async () => {
    const [one, two, three] = [user(1), user(2), user(3)];
    await act("askFriend", one, two);
    expect(await answer("acceptFriend", one, two)).toBe("not-found");
    expect(await answer("acceptFriend", three, one)).toBe("not-found");
    expect(await answer("withdrawRequest", two, one)).toBe("not-found");
    expect(await answer("declineFriend", two, two)).toBe("not-found");
    expect(await answer("declineFriend", two, one)).toBe("declined");

    await act("askFriend", one, two);
    expect(await answer("withdrawRequest", one, two)).toBe("withdrawn");

    await act("askFriend", one, two);
    expect(await answer("acceptFriend", two, one)).toBe("befriended");
    expect(await answer("acceptFriend", two, one)).toBe("not-found");
  });
});

describe("game social: blocking", () => {
  test("blocking ends friendship and requests, and unblocking allows asking again", async () => {
    const [one, two, three] = [user(1), user(2), user(3)];
    await act("askFriend", one, two);
    await accept(two, one);
    await act("askFriend", three, one);

    expect(await act("block", one, two)).toBe("blocked");
    expect(await act("block", one, three)).toBe("blocked");
    expect(await rowsOf(gameFriendshipTable)).toHaveLength(0);
    expect(
      await call<boolean>({ kind: "isBlockedBetween", userId: two.id, otherId: one.id }, two),
    ).toBe(true);
    expect(await act("askFriend", one, two)).toBe("you-blocked-them");

    expect(await act("unblock", one, two)).toBe("unblocked");
    expect(await act("askFriend", two, one)).toBe("requested");
  });

  test("a blocked player is answered like for an unknown one", async () => {
    const [one, two] = [user(1), user(2)];
    await act("block", one, two);
    const blocked = await act("askFriend", two, one);
    const unknown = await call<string>({ kind: "askFriend", userId: UNKNOWN_PLAYER }, two);
    expect(blocked).toBe("unavailable");
    expect(unknown).toBe(blocked);
  });
});

describe("game social: reports", () => {
  test("the same open report counts once, and a day has a limit", async () => {
    const [one, two] = [user(1), user(2)];
    expect(await report(one, two, "a")).toEqual({ kind: "reported" });
    expect(await report(one, two, "a")).toEqual({ kind: "already-reported" });
    expect(await report(one, two, "b")).toEqual({ kind: "reported" });
    expect(await report(one, two)).toEqual({ kind: "reported" });
    expect(await report(one, two)).toEqual({ kind: "already-reported" });
    const retryAt = instant("2026-03-05T00:00:00Z").epochMilliseconds;
    expect(await report(one, two, "c")).toEqual({ kind: "daily-limit", retryAt });
    clock.set(getTemporal().Instant.fromEpochMilliseconds(retryAt));
    expect(await report(one, two, "c")).toEqual({ kind: "reported" });
  });

  test("nobody reports himself", async () => {
    const one = user(1);
    expect(await report(one, one)).toEqual({ kind: "self" });
  });

  test("a decision is kept, and the reporter sees the verdict but no note", async () => {
    const [one, two] = [user(1), user(2)];
    await report(one, two);
    const [waiting] = (await openReports()).reports;
    const id = waiting?.id ?? "";
    expect(await decide(id)).toEqual({ kind: "decided", reportedId: two.id });
    expect(await decide(id)).toEqual({ kind: "already-decided" });
    expect((await openReports()).reports).toEqual([]);

    const own = await call<{ reports: OwnReport[] }>({ kind: "ownReports" }, one);
    expect(own.reports[0]).toMatchObject({
      verdict: "violation",
      decidedAt: instant(NOON).epochMilliseconds,
    });
    expect(JSON.stringify(own)).not.toContain("seen it");
    expect(JSON.stringify(own)).not.toContain(staff().id);
  });

  test("the export shows only decided reports about a player, without people or note", async () => {
    const [one, two] = [user(1), user(2)];
    await report(one, two, "decided");
    await report(one, two, "waiting");
    const decided = (await openReports()).reports.find(({ subjectId }) => subjectId === "decided");
    await decide(decided?.id ?? "");

    const exported = await gameReportExportHook(hookCtxOf(two));
    expect(exported?.rows).toEqual([
      {
        reason: "insult",
        subjectKind: "message",
        subjectId: "decided",
        evidence: "rude words",
        verdict: "violation",
        decidedAt: instant("2026-03-04T00:00:00Z").epochMilliseconds,
      },
    ]);
  });

  test("clean-up forgets only old decided reports", async () => {
    const [one, two] = [user(1), user(2)];
    await report(one, two, "old");
    await report(one, two, "waiting");
    const [first] = (await openReports()).reports;
    await decide(first?.id ?? "");
    clock.advance({ seconds: 11 * DAY_SECONDS });
    await report(one, two, "new");
    const fresh = (await openReports()).reports.find(({ subjectId }) => subjectId === "new");
    await decide(fresh?.id ?? "");

    await runJob(stack, "game-social:job:prune-reports");
    const own = await call<{ reports: OwnReport[] }>({ kind: "ownReports" }, one);
    const kept = own.reports.map(({ subjectId }) => subjectId);
    expect(kept.toSorted()).toEqual(["new", "waiting"]);
  });
});

describe("game social: retention of taken-over decisions", () => {
  test("a decision older than keepDecidedDays survives the import and goes with the next clean-up", async () => {
    const [one, two] = [user(1), user(2)];
    const old = instant("2025-01-01T00:00:00Z").epochMilliseconds;
    await game.run(stack, staff(), (ctx) =>
      social.importReport(ctx, {
        formerId: "17",
        reporterId: one.id,
        userId: two.id,
        reason: "insult",
        reportedAt: old,
        decision: { verdict: "violation", decidedAt: old },
      }),
    );
    const ownCount = async () =>
      (await call<{ reports: OwnReport[] }>({ kind: "ownReports" }, one)).reports.length;
    expect(await ownCount()).toBe(1);
    await runJob(stack, "game-social:job:prune-reports");
    expect(await ownCount()).toBe(0);
  });
});

describe("game social: account deletion", () => {
  test("removes everything in both directions", async () => {
    const [leaving, friend, other] = [user(1), user(2), user(3)];
    await act("askFriend", leaving, friend);
    await act("askFriend", friend, leaving);
    await act("block", leaving, other);
    await act("block", other, leaving);
    await report(leaving, friend);
    await report(friend, leaving);

    const hookCtx = hookCtxOf(leaving);
    await gameFriendshipDeleteHook(hookCtx, "delete");
    await gameBlockDeleteHook(hookCtx, "delete");
    await gameReportDeleteHook(hookCtx, "delete");

    expect(await rowsOf(gameFriendshipTable)).toHaveLength(0);
    expect(await rowsOf(gameBlockTable)).toHaveLength(0);
    expect((await openReports()).reports).toEqual([]);
    const own = await call<{ reports: OwnReport[] }>({ kind: "ownReports" }, friend);
    expect(own.reports).toEqual([]);
  });
});

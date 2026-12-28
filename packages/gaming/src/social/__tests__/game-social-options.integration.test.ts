import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { createTenantDb, selectMany } from "@cosmicdrift/kumiko-framework/db";
import { SYSTEM_TENANT_ID, type UserDataHookCtx } from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { getTemporal } from "@cosmicdrift/kumiko-framework/time";
import { createManualClock } from "@cosmicdrift/kumiko-testing/helpers";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import type { SocialContext } from "../context.ts";
import { createGameSocial } from "../game-social.ts";
import { gameBlockTable, gameFriendshipTable } from "../table.ts";
import {
  gameFriendshipExportHook,
  gameReportExportHook,
  reportExportHook,
} from "../user-data-feature.ts";
import { createHandlerGame } from "./handler-game.ts";

const social = createGameSocial({
  isPlayer: async () => true,
  reportReasons: ["insult"],
  decisionReasons: ["rule-broken", "no-proof"],
  reportExtra: z.object({ flagged: z.boolean(), confidence: z.number() }),
  rejectedReportCooldownHours: 24,
  maxReportsPerDay: "unlimited",
  maxBlocks: "unlimited",
  maxFriends: 1,
  keepFriendshipOnBlock: true,
});
const game = createHandlerGame();

const instant = (iso: string) => getTemporal().Instant.from(iso);
const NOON = "2026-03-04T12:00:00Z";
const EARLIER = instant("2025-11-01T08:00:00Z").epochMilliseconds;
const clock = createManualClock(instant(NOON));

let stack: TestStack;
let tenantCounter = 2000;
let tenantId = testTenantId(tenantCounter);

beforeAll(async () => {
  stack = await setupTestStack({
    features: [social.feature, game.feature],
    extraContext: { clock },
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
const run = <Value>(as: User, action: (ctx: SocialContext) => Promise<Value>) =>
  game.run(stack, as, action);

const befriend = async (one: User, two: User) => {
  await run(one, (ctx) => social.askFriend(ctx, two.id));
  await run(two, (ctx) => social.askFriend(ctx, one.id));
};
const friendIds = async (as: User) =>
  (await run(as, (ctx) => social.friends(ctx, as.id))).players.map(({ userId }) => userId);
const report = (as: User, target: User, subjectId?: string) =>
  run(as, (ctx) =>
    social.report(ctx, {
      userId: target.id,
      reason: "insult",
      ...(subjectId && { subject: { kind: "message", id: subjectId } }),
    }),
  );
const openReports = async () =>
  (await run(staff(), (ctx) => social.listReports(ctx, { outcome: "open" }))).reports;
const reportById = (id: string) => run(staff(), (ctx) => social.reportById(ctx, id));

describe("game social: own block and hidden friendship", () => {
  test("a block hides the friendship everywhere and unblocking brings it back", async () => {
    const [one, two] = [user(1), user(2)];
    await befriend(one, two);
    await run(one, (ctx) => social.block(ctx, two.id));

    expect(await friendIds(one)).toEqual([]);
    expect(await friendIds(two)).toEqual([]);
    expect(await run(two, (ctx) => social.areFriends(ctx, two.id, one.id))).toBe(false);
    expect(await run(one, (ctx) => social.hasBlocked(ctx, one.id, two.id))).toBe(true);
    expect(await run(one, (ctx) => social.hasBlocked(ctx, two.id, one.id))).toBe(false);

    await run(one, (ctx) => social.unblock(ctx, two.id));
    expect(await friendIds(one)).toEqual([two.id]);
    expect(await friendIds(two)).toEqual([one.id]);
  });

  test("a blocked player learns nothing of the block from the export or from removing", async () => {
    const [one, two] = [user(1), user(2)];
    await befriend(one, two);
    await run(one, (ctx) => social.block(ctx, two.id));

    expect(await gameFriendshipExportHook(hookCtxOf(two))).toBeNull();
    expect((await gameFriendshipExportHook(hookCtxOf(one)))?.rows).toMatchObject([
      { userId: two.id },
    ]);
    expect(await run(two, (ctx) => social.removeFriend(ctx, one.id))).toBe("not-found");

    await run(one, (ctx) => social.unblock(ctx, two.id));
    expect(await friendIds(two)).toEqual([one.id]);
  });

  test("asking lifts only the own block, and only if the request goes through", async () => {
    const [one, two, three] = [user(1), user(2), user(3)];
    await run(one, (ctx) => social.block(ctx, two.id));
    const lift = (as: User, other: User) =>
      run(as, (ctx) => social.askFriend(ctx, other.id, { liftOwnBlock: true }));

    expect(await run(one, (ctx) => social.askFriend(ctx, two.id))).toBe("you-blocked-them");
    expect(await lift(two, one)).toBe("unavailable");

    await befriend(one, three);
    expect(await lift(one, two)).toBe("too-many-friends");
    expect(await run(one, (ctx) => social.hasBlocked(ctx, one.id, two.id))).toBe(true);

    await run(one, (ctx) => social.removeFriend(ctx, three.id));
    expect(await lift(one, two)).toBe("requested");
    expect(await run(one, (ctx) => social.hasBlocked(ctx, one.id, two.id))).toBe(false);
  });

  test("the other player's block survives a lifting request", async () => {
    const [one, two] = [user(1), user(2)];
    await run(one, (ctx) => social.block(ctx, two.id));
    await run(two, (ctx) => social.block(ctx, one.id));
    expect(await run(one, (ctx) => social.askFriend(ctx, two.id, { liftOwnBlock: true }))).toBe(
      "unavailable",
    );
    expect(await selectMany(stack.db, gameBlockTable, { tenantId })).toHaveLength(2);
  });
});

describe("game social: decisions and extra data", () => {
  test("the reporter sees the decision reason, never the extra data", async () => {
    const [one, two] = [user(1), user(2)];
    await report(one, two);
    const id = (await openReports())[0]?.id ?? "";
    const extra = { flagged: true, confidence: 0.75 };
    expect(await run(staff(), (ctx) => social.setReportExtra(ctx, id, extra))).toBe("set");
    expect(await run(staff(), (ctx) => social.setReportExtra(ctx, id, extra))).toBe("already-set");
    expect((await reportById(id))?.extra).toEqual(extra);

    await run(staff(), (ctx) =>
      social.decide(ctx, id, { verdict: "violation", reason: "rule-broken" }),
    );
    const own = (await run(one, (ctx) => social.ownReports(ctx, one.id))).reports;
    expect(own[0]?.decisionReason).toBe("rule-broken");
    expect(JSON.stringify(own)).not.toContain("confidence");

    const exported = await gameReportExportHook(hookCtxOf(two));
    expect(exported?.rows).toEqual([
      {
        reason: "insult",
        subjectKind: null,
        subjectId: null,
        evidence: null,
        verdict: "violation",
        decisionReason: "rule-broken",
        extra,
        decidedAt: instant("2026-03-04T00:00:00Z").epochMilliseconds,
      },
    ]);
    expect(JSON.stringify(exported)).not.toContain(one.id);
    expect(JSON.stringify(exported)).not.toContain(id);
    expect((await gameReportExportHook(hookCtxOf(one)))?.rows).toEqual(own);

    const trimmed = await reportExportHook({ exportReportExtra: false })(hookCtxOf(two));
    expect(JSON.stringify(trimmed)).toContain("rule-broken");
    expect(JSON.stringify(trimmed)).not.toContain("confidence");
  });

  test("unknown ids are not found", async () => {
    expect(await reportById("nonsense")).toBeNull();
    const extra = { flagged: false, confidence: 0 };
    expect(
      await run(staff(), (ctx) => social.setReportExtra(ctx, crypto.randomUUID(), extra)),
    ).toBe("not-found");
  });

  test("all open reports about a player are decided at once", async () => {
    const [one, two, three, four] = [user(1), user(2), user(3), user(4)];
    await report(one, three, "a");
    await report(one, three, "b");
    await report(two, three);
    await report(one, four);
    // The system tenant's reports are not part of another tenant's counts or decisions.
    const elsewhere = createTestUser({ id: 7, roles: ["User"], tenantId: SYSTEM_TENANT_ID });
    await report(elsewhere, three);
    expect(await run(staff(), (ctx) => social.reportCount(ctx, { outcome: "open" }))).toBe(4);
    expect(await run(staff(), (ctx) => social.reportedPlayerCount(ctx, { outcome: "open" }))).toBe(
      2,
    );

    const decideThree = () =>
      run(staff(), (ctx) => social.decideAllAbout(ctx, three.id, { verdict: "violation" }));
    expect(await decideThree()).toBe(3);
    expect(await decideThree()).toBe(0);
    expect(await run(staff(), (ctx) => social.reportCount(ctx, { outcome: "open" }))).toBe(1);
    expect(await run(staff(), (ctx) => social.reportedPlayerCount(ctx, { outcome: "open" }))).toBe(
      1,
    );
  });

  test("a report filed after the reading stays open when only the read ones are decided", async () => {
    const [one, two, three] = [user(1), user(2), user(3)];
    await report(one, three);
    const read = (await openReports()).map((open) => open.id);
    await report(two, three);

    const decideRead = (reportIds: readonly string[]) =>
      run(staff(), (ctx) =>
        social.decideAllAbout(ctx, three.id, { verdict: "violation", reportIds }),
      );
    expect(await decideRead([])).toBe(0);
    expect(await decideRead(read)).toBe(1);
    expect((await openReports()).map((open) => open.reporterId)).toEqual([two.id]);
  });

  test("a dismissed report starts a cooldown, an upheld one does not", async () => {
    const [one, two, three] = [user(1), user(2), user(3)];
    await report(one, two);
    await report(one, three);
    await run(staff(), (ctx) => social.decideAllAbout(ctx, two.id, { verdict: "no-violation" }));
    await run(staff(), (ctx) => social.decideAllAbout(ctx, three.id, { verdict: "violation" }));

    const retryAt = instant(NOON).epochMilliseconds + 24 * 3_600_000;
    expect(await report(one, two, "again")).toEqual({ kind: "cooldown", retryAt });
    expect(await report(one, three, "again")).toEqual({ kind: "reported" });
    expect(await report(three, two)).toEqual({ kind: "reported" });
    clock.set(getTemporal().Instant.fromEpochMilliseconds(retryAt));
    expect(await report(one, two, "again")).toEqual({ kind: "reported" });
  });
});

const hookCtxOf = ({ id }: User): UserDataHookCtx => ({
  db: createTenantDb({ db: stack.db, tenantId, mode: "tenant" }),
  registry: stack.registry,
  tenantId,
  userId: id,
});

describe("game social: taking over existing data", () => {
  test("friendships and blocks keep their time, ignore limits and remove nothing", async () => {
    const [one, two, three] = [user(1), user(2), user(3)];
    const friendship = (other: User) =>
      run(staff(), (ctx) =>
        social.importFriendship(ctx, { userId: one.id, otherId: other.id, since: EARLIER }),
      );
    const block = () =>
      run(staff(), (ctx) =>
        social.importBlock(ctx, { userId: one.id, blockedUserId: two.id, since: EARLIER }),
      );

    expect(await friendship(two)).toBe("imported");
    expect(await friendship(three)).toBe("imported");
    expect(await friendship(three)).toBe("already-there");
    expect(await friendship(one)).toBe("self");
    expect(await block()).toBe("imported");
    expect(await block()).toBe("already-there");

    expect(await selectMany(stack.db, gameFriendshipTable, { tenantId })).toHaveLength(2);
    expect(await friendIds(one)).toEqual([three.id]);
    expect((await run(one, (ctx) => social.friends(ctx, one.id))).players[0]?.since).toBe(EARLIER);
  });
});

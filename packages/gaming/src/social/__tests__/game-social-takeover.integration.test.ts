import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/db";
import { createSystemUser, type UserDataHookCtx } from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { getTemporal } from "@cosmicdrift/kumiko-framework/time";
import { createManualClock } from "@cosmicdrift/kumiko-testing/helpers";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import type { SocialContext } from "../context.ts";
import { createGameSocial } from "../game-social.ts";
import { gameReportDeleteHook } from "../user-data-feature.ts";
import { createHandlerGame } from "./handler-game.ts";
import { filed, formerFeature, formerReports, reportFiled, social } from "./takeover-game.ts";

const game = createHandlerGame();

const instant = (iso: string) => getTemporal().Instant.from(iso);
const EARLIER = instant("2024-11-01T08:00:00Z").epochMilliseconds;
const clock = createManualClock(instant("2026-03-04T12:00:00Z"));

let stack: TestStack;
let tenantCounter = 2200;
let tenantId = testTenantId(tenantCounter);

beforeAll(async () => {
  stack = await setupTestStack({
    features: [social.feature, formerFeature, game.feature],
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
  filed.length = 0;
  reportFiled.also = undefined;
});

const user = (number: number) =>
  createTestUser({ id: tenantCounter * 100 + number, roles: ["User"], tenantId });
type User = ReturnType<typeof user>;
const staff = () => user(99);
const run = <Value>(as: User, action: (ctx: SocialContext) => Promise<Value>) =>
  game.run(stack, as, action);

const importReport = (reporter: User, target: User, formerId: string) =>
  run(staff(), (ctx) =>
    social.importReport(ctx, {
      formerId,
      reporterId: reporter.id,
      userId: target.id,
      reason: "insult",
      evidence: "old words",
      reportedAt: EARLIER,
      mark: "needs-staff",
      decision: { verdict: "violation", decidedAt: EARLIER },
    }),
  );
const reportById = (id: string) => run(staff(), (ctx) => social.reportById(ctx, id));
const report = (as: User, target: User) =>
  run(as, (ctx) => social.report(ctx, { userId: target.id, reason: "insult" }));
const openReports = async () =>
  (await run(staff(), (ctx) => social.listReports(ctx, { outcome: "open" }))).reports;
const incoming = async (as: User) =>
  (await run(staff(), (ctx) => social.incomingRequests(ctx, as.id))).players;
const friendIds = async (as: User) =>
  (await run(staff(), (ctx) => social.friends(ctx, as.id))).players.map(({ userId }) => userId);

describe("game social: taking over reports", () => {
  test("imports although the game's own stream still sits under the former id", async () => {
    const [one, two] = [user(1), user(2)];
    const formerId = crypto.randomUUID();
    await run(staff(), async (ctx) => {
      const created = await formerReports.create(
        { id: formerId, title: "former" },
        staff(),
        ctx.db,
      );
      expect(created.isSuccess).toBe(true);
    });

    expect(await importReport(one, two, formerId)).toBe("imported");
    expect(await importReport(one, two, formerId)).toBe("already-there");

    const found = await reportById(formerId);
    expect(found).toMatchObject({
      imported: true,
      evidence: "old words",
      outcome: "violation",
      mark: "needs-staff",
      reportedAt: EARLIER,
      decidedAt: EARLIER,
    });
    expect(found?.id).not.toBe(formerId);
    expect(await reportById(found?.id ?? "")).toEqual(found);
    const all = await run(staff(), (ctx) => social.listReports(ctx));
    expect(all.reports).toHaveLength(1);
  });

  test("a forgotten report does not come back", async () => {
    const [one, two] = [user(1), user(2)];
    await importReport(one, two, "41");
    const hookCtx: UserDataHookCtx = {
      db: createTenantDb({ db: stack.db, tenantId, mode: "tenant" }),
      registry: stack.registry,
      tenantId,
      userId: two.id,
    };
    await gameReportDeleteHook(hookCtx, "delete");
    expect(await importReport(one, two, "41")).toBe("forgotten");
    expect(await reportById("41")).toBeNull();
  });

  test("onReportFiled runs for a filed report, never for an imported one", async () => {
    const [one, two] = [user(1), user(2)];
    await importReport(one, two, "7");
    await report(one, two);
    await stack.drainJobs();
    expect(filed).toEqual([(await openReports())[0]?.id ?? "missing"]);
  });

  test("onReportFiled reads and decides reports as the system user", async () => {
    const [one, two, three] = [user(1), user(2), user(3)];
    await report(one, three);
    await report(two, three);
    await stack.drainJobs();
    const seen: unknown[] = [];
    reportFiled.also = async (filedReport, reports, ctx) => {
      const open = { outcome: "open" } as const;
      seen.push(
        (await reports.listReports(ctx, open)).reports.length,
        (await reports.listReportedPlayers(ctx, open)).players.length,
        await reports.reportCount(ctx, open),
        await reports.reportedPlayerCount(ctx, open),
        (await reports.decide(ctx, filedReport.id, { verdict: "violation" })).kind,
        await reports.decideAllAbout(ctx, three.id, { verdict: "no-violation" }),
      );
    };

    await report(one, two);
    await report(two, one);
    await stack.drainJobs();

    expect(seen).toEqual([4, 3, 4, 3, "decided", 2, 1, 1, 1, 1, "decided", 0]);
    const decided = await run(staff(), (ctx) =>
      social.listReports(ctx, { outcome: "violation", reportedId: two.id }),
    );
    expect(decided.reports[0]?.decidedBy).toBe(String(createSystemUser(tenantId).id));
  });
});

describe("game social: deciding by former ids", () => {
  test("decideAllAbout takes former ids and ignores what is not an id", async () => {
    const [one, two] = [user(1), user(2)];
    await run(staff(), (ctx) =>
      social.importReport(ctx, {
        formerId: "2",
        reporterId: one.id,
        userId: two.id,
        reason: "insult",
        reportedAt: EARLIER,
      }),
    );
    const decide = (reportIds: string[]) =>
      run(staff(), (ctx) =>
        social.decideAllAbout(ctx, two.id, { verdict: "violation", reportIds }),
      );

    expect(await decide(["not-an-id"])).toBe(0);
    expect(await decide(["not-an-id", "2"])).toBe(1);
  });
});

describe("game social: report marks", () => {
  test("filter and count by mark, outcome and reported player", async () => {
    const [one, two, three] = [user(1), user(2), user(3)];
    await importReport(one, two, "1");
    await report(one, two);
    await report(one, three);
    const [first] = await openReports();
    const id = first?.id ?? "";
    expect(await run(staff(), (ctx) => social.setReportMark(ctx, id, "looks-fine"))).toBe("set");

    const count = (filter: Parameters<typeof social.reportCount>[1]) =>
      run(staff(), (ctx) => social.reportCount(ctx, filter));
    expect(await count({})).toBe(3);
    expect(await count({ mark: "looks-fine", outcome: "open" })).toBe(1);
    expect(await count({ mark: null })).toBe(1);
    expect(await count({ outcome: "decided" })).toBe(1);
    expect(await count({ reportedId: two.id })).toBe(2);
    expect(await run(staff(), (ctx) => social.reportedPlayerCount(ctx, {}))).toBe(2);

    const list = async (filter: Parameters<typeof social.listReports>[1]) =>
      (await run(staff(), (ctx) => social.listReports(ctx, filter))).reports;
    expect((await list({ mark: "looks-fine" })).map((one) => one.id)).toEqual([id]);
    expect(await list({ outcome: "decided", reportedId: two.id })).toHaveLength(1);
    expect(await list({ mark: null })).toHaveLength(1);

    const page = await run(staff(), (ctx) => social.listReports(ctx, { limit: 2 }));
    const rest = await run(staff(), (ctx) =>
      social.listReports(ctx, { limit: 2, cursor: page.nextCursor ?? "" }),
    );
    expect(page.reports).toHaveLength(2);
    expect(rest.reports).toHaveLength(1);
  });

  test("lists the reported players page by page with reasons, waiting time and marks", async () => {
    const [one, two, three, four, five] = [user(1), user(2), user(3), user(4), user(5)];
    await importReport(one, three, "1");
    await run(staff(), (ctx) =>
      social.importReport(ctx, {
        formerId: "2",
        reporterId: four.id,
        userId: three.id,
        reason: "name",
        reportedAt: EARLIER,
      }),
    );
    await report(one, three);
    await report(two, three);
    await report(one, four);
    await report(one, five);
    const marked = (await openReports()).find(
      (open) => open.reporterId === one.id && open.reportedId === three.id,
    );
    await run(staff(), (ctx) => social.setReportMark(ctx, marked?.id ?? "", "looks-fine"));

    const players = (filter: Parameters<typeof social.listReportedPlayers>[1]) =>
      run(staff(), (ctx) => social.listReportedPlayers(ctx, filter));
    const first = await players({ outcome: "open", limit: 2 });
    const rest = await players({ outcome: "open", limit: 2, cursor: first.nextCursor ?? "" });
    const now = clock.now().epochMilliseconds;
    expect(first.players).toHaveLength(2);
    expect(rest.players).toHaveLength(1);
    expect(rest.nextCursor).toBeNull();
    const all = [...first.players, ...rest.players];
    expect(all.map((player) => player.reportedId)).toEqual([three.id, four.id, five.id].toSorted());
    expect(all.find((player) => player.reportedId === three.id)).toEqual({
      reportedId: three.id,
      reportCount: 3,
      earliestReportedAt: EARLIER,
      latestReportedAt: now,
      reasons: [
        { reason: "name", reportCount: 1 },
        { reason: "insult", reportCount: 2 },
      ],
      unmarkedCount: 2,
      marks: ["looks-fine"],
    });

    expect((await players({ reportedId: three.id })).players).toMatchObject([
      { reportCount: 4, unmarkedCount: 2, marks: ["looks-fine", "needs-staff"] },
    ]);
    expect((await players({ outcome: "decided" })).players).toMatchObject([
      {
        reportedId: three.id,
        reportCount: 1,
        earliestReportedAt: EARLIER,
        latestReportedAt: EARLIER,
        unmarkedCount: 0,
      },
    ]);
    expect((await players({ mark: null })).players.map((player) => player.marks)).toEqual([
      [],
      [],
      [],
    ]);
  });

  test("only configured, short marks exist", () => {
    for (const mark of ["Jane Doe wrote this", "x".repeat(41), ""]) {
      expect(() =>
        createGameSocial({
          isPlayer: async () => true,
          reportReasons: ["insult"],
          reportMarks: [mark],
        }),
      ).toThrow("report mark");
    }
  });

  test("an unknown mark is refused", async () => {
    const attempt = run(staff(), (ctx) =>
      // @ts-expect-error not one of the configured marks
      social.setReportMark(ctx, crypto.randomUUID(), "other"),
    );
    await expect(attempt).rejects.toThrow("invalid_mark");
  });

  test("decisions kept forever need no clean-up job", () => {
    expect(Object.keys(social.feature.jobs)).toEqual(["report-filed"]);
  });
});

describe("game social: friend requests", () => {
  test("keeps sender, recipient and time, once, and answers to the former id", async () => {
    const [one, two] = [user(1), user(2)];
    const formerId = crypto.randomUUID();
    const take = () =>
      run(staff(), (ctx) =>
        social.importFriendRequest(ctx, {
          formerId,
          fromUserId: one.id,
          toUserId: two.id,
          askedAt: EARLIER,
        }),
      );
    expect(await take()).toBe("imported");
    expect(await take()).toBe("already-there");
    expect(await incoming(two)).toEqual([
      { userId: one.id, since: EARLIER, requestId: expect.any(String) },
    ]);

    expect(await run(one, (ctx) => social.acceptFriend(ctx, { requestId: formerId }))).toBe(
      "not-found",
    );
    expect(await run(two, (ctx) => social.acceptFriend(ctx, { requestId: formerId }))).toBe(
      "befriended",
    );
    expect(await friendIds(one)).toEqual([two.id]);
    expect(await take()).toBe("already-there");
  });

  test("refusals carry their reason, and a crossing request makes friends", async () => {
    const [one, two, three] = [user(1), user(2), user(3)];
    const take = (from: User, to: User) =>
      run(staff(), (ctx) =>
        social.importFriendRequest(ctx, { fromUserId: from.id, toUserId: to.id, askedAt: EARLIER }),
      );
    await run(one, (ctx) => social.block(ctx, three.id));
    expect(await take(one, one)).toBe("self");
    expect(await take(three, one)).toBe("blocked");
    expect(await take(one, two)).toBe("imported");
    expect(await take(two, one)).toBe("befriended");
    expect(await friendIds(two)).toEqual([one.id]);
  });

  test("the request id is stable and only the right side may use it", async () => {
    const [one, two, three] = [user(1), user(2), user(3)];
    await run(one, (ctx) => social.askFriend(ctx, two.id));
    const requestId = (await incoming(two))[0]?.requestId ?? "";
    const sent = await run(one, (ctx) => social.outgoingRequests(ctx, one.id));
    expect(sent.players[0]?.requestId).toBe(requestId);

    const ref = { requestId };
    expect(await run(three, (ctx) => social.declineFriend(ctx, ref))).toBe("not-found");
    expect(await run(one, (ctx) => social.declineFriend(ctx, ref))).toBe("not-found");
    expect(await run(two, (ctx) => social.withdrawRequest(ctx, ref))).toBe("not-found");
    expect(await run(two, (ctx) => social.declineFriend(ctx, ref))).toBe("declined");

    await run(one, (ctx) => social.askFriend(ctx, two.id));
    const next = (await incoming(two))[0]?.requestId ?? "";
    expect(next).not.toBe(requestId);
    expect(await run(one, (ctx) => social.withdrawRequest(ctx, { requestId: next }))).toBe(
      "withdrawn",
    );
  });
});

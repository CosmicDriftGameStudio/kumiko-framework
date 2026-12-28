import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { createTenantDb, selectMany } from "@cosmicdrift/kumiko-framework/db";
import { SYSTEM_TENANT_ID, type UserDataHookCtx } from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { getTemporal } from "@cosmicdrift/kumiko-framework/time";
import { createManualClock, runJob } from "@cosmicdrift/kumiko-testing/helpers";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import type { MarkedDaysPage, PlayerDay, RareAppVersion } from "../day-counts.ts";
import type { GameSanctionLevel } from "../entity.ts";
import type { LiftOutcome, Restriction, Sanction, SanctionPage } from "../restrictions.ts";
import { gameSanctionDayTable } from "../table.ts";
import {
  gameSanctionDayDeleteHook,
  gameSanctionDayExportHook,
  gameSanctionDeleteHook,
  gameSanctionExportHook,
} from "../user-data-feature.ts";
import { type Call, gameFeature, sanctions } from "./staff-game.ts";

const instant = (iso: string) => getTemporal().Instant.from(iso);
const NOON = "2026-03-04T12:00:00Z";
const NOON_MS = instant(NOON).epochMilliseconds;
const HOUR_MS = 3_600_000;
const clock = createManualClock(instant(NOON));

let stack: TestStack;
let tenantCounter = 1600;
let tenantId = testTenantId(tenantCounter);

beforeAll(async () => {
  stack = await setupTestStack({
    features: [sanctions.feature, gameFeature],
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

async function call<Value>(request: Call, as: User = staff()): Promise<Value> {
  const data = await stack.http.writeOk<{ readonly value: Value }>(
    "test-staff:write:call",
    { call: request },
    as,
  );
  return data.value;
}

const impose = (target: User, level: GameSanctionLevel, until?: number) =>
  call<Sanction>({ kind: "impose", userId: target.id, level, reason: "spam", until });
const restrictionOf = (target: User) =>
  call<Restriction>({ kind: "restriction", userId: target.id });
const report = (as: User, counts: { points?: number; rejected?: number; appVersion?: string }) =>
  call<null>({ kind: "report", ...counts }, as);
const marked = (request: { limit?: number; cursor?: string } = {}) =>
  call<MarkedDaysPage>({ kind: "marked", ...request });
const daysOf = (target: User) => call<PlayerDay[]>({ kind: "days", userId: target.id });

const hookCtx = (userId: string): UserDataHookCtx => ({
  db: createTenantDb({ db: stack.db, tenantId, mode: "tenant" }),
  registry: stack.registry,
  tenantId,
  userId,
});

describe("game sanctions: restrictions", () => {
  test("imposing and lifting leaves a readable history", async () => {
    const player = user(1);
    const sanction = await impose(player, "mute");
    expect(await restrictionOf(player)).toEqual({
      isMuted: true,
      isBanned: false,
      mutedUntil: null,
      bannedUntil: null,
      warnings: 0,
    });

    clock.advance({ seconds: 60 });
    const lift = () => call<LiftOutcome>({ kind: "lift", id: sanction.id });
    expect(await lift()).toEqual({ kind: "lifted", userId: player.id });
    expect(await lift()).toEqual({ kind: "already-ended" });
    expect(await restrictionOf(player)).toMatchObject({ isMuted: false });
    const history = await call<SanctionPage>({ kind: "history", userId: player.id });
    expect(history.sanctions).toEqual([
      {
        id: sanction.id,
        userId: player.id,
        level: "mute",
        reason: "spam",
        imposedBy: staff().id,
        imposedAt: NOON_MS,
        until: null,
        liftedAt: NOON_MS + 60_000,
        liftedBy: staff().id,
      },
    ]);
  });

  test("a timed restriction ends by itself", async () => {
    const player = user(1);
    await impose(player, "ban", NOON_MS + HOUR_MS);
    expect(await restrictionOf(player)).toEqual({
      isMuted: true,
      isBanned: true,
      mutedUntil: NOON_MS + HOUR_MS,
      bannedUntil: NOON_MS + HOUR_MS,
      warnings: 0,
    });
    clock.advance({ seconds: 3600 });
    expect(await restrictionOf(player)).toEqual({
      isMuted: false,
      isBanned: false,
      mutedUntil: null,
      bannedUntil: null,
      warnings: 0,
    });
  });

  test("mute and ban together, and one of two lifted", async () => {
    const player = user(1);
    await impose(player, "mute", NOON_MS + 2 * HOUR_MS);
    const first = await impose(player, "ban", NOON_MS + HOUR_MS);
    expect(await restrictionOf(player)).toMatchObject({
      mutedUntil: NOON_MS + 2 * HOUR_MS,
      bannedUntil: NOON_MS + HOUR_MS,
    });
    await impose(player, "ban");
    expect(await restrictionOf(player)).toMatchObject({
      isMuted: true,
      isBanned: true,
      mutedUntil: null,
      bannedUntil: null,
    });
    await call({ kind: "lift", id: first.id });
    expect(await restrictionOf(player)).toMatchObject({ isBanned: true });
  });

  test("a warning is on record but restricts nothing", async () => {
    const player = user(1);
    await impose(player, "warning");
    expect(await restrictionOf(player)).toEqual({
      isMuted: false,
      isBanned: false,
      mutedUntil: null,
      bannedUntil: null,
      warnings: 1,
    });
    const history = await call<SanctionPage>({ kind: "history", userId: player.id });
    expect(history.sanctions).toMatchObject([{ level: "warning", reason: "spam" }]);
  });

  test("a level of the game's own restricts nothing and lists who is under it", async () => {
    const [first, second, third] = [user(1), user(2), user(3)];
    for (const player of [first, second]) {
      await call({ kind: "impose", userId: player.id, level: "unranked", reason: "cheating" });
    }
    await impose(third, "ban");
    expect(await restrictionOf(first)).toMatchObject({ isMuted: false, isBanned: false });
    expect(await call<Sanction<string>[]>({ kind: "inForceOf", userId: first.id })).toMatchObject([
      { level: "unranked", reason: "cheating" },
    ]);

    const seen: string[] = [];
    let cursor: string | undefined;
    do {
      const page: SanctionPage<string> = await call({
        kind: "inForceByLevel",
        level: "unranked",
        limit: 1,
        cursor,
      });
      seen.push(...page.sanctions.map(({ userId }) => userId));
      cursor = page.nextCursor ?? undefined;
    } while (cursor !== undefined);
    expect(seen.sort()).toEqual([first.id, second.id].sort());
  });

  test("a reason is required unless the game says otherwise", async () => {
    const player = user(1);
    const request = { kind: "impose", userId: player.id, level: "mute" } as const;
    await stack.http.writeErr("test-staff:write:call", { call: request }, staff());
    const sanction = await call<Sanction>({ ...request, isLenient: true });
    expect(sanction.reason).toBeNull();
    const history = await call<SanctionPage>({ kind: "history", userId: player.id });
    expect(history.sanctions).toMatchObject([{ id: sanction.id, reason: null }]);
  });

  test("a system tenant's ban stays in the system tenant", async () => {
    const player = user(1);
    const systemStaff = createTestUser({
      id: tenantCounter * 100 + 98,
      roles: ["User"],
      tenantId: SYSTEM_TENANT_ID,
    });
    const foreign = await call<Sanction>(
      { kind: "impose", userId: player.id, level: "ban", reason: "spam" },
      systemStaff,
    );

    expect(await restrictionOf(player)).toMatchObject({ isMuted: false, isBanned: false });
    const history = await call<SanctionPage>({ kind: "history", userId: player.id });
    expect(history.sanctions).toEqual([]);
    const list = await call<SanctionPage>({ kind: "banned" });
    expect(list.sanctions).toEqual([]);
    expect(await call<LiftOutcome>({ kind: "lift", id: foreign.id })).toEqual({
      kind: "not-found",
    });
    expect(await gameSanctionExportHook(hookCtx(player.id))).toBeNull();
    await gameSanctionDeleteHook(hookCtx(player.id), "delete");
    const kept = await call<SanctionPage>({ kind: "history", userId: player.id }, systemStaff);
    expect(kept.sanctions.map(({ id }) => id)).toEqual([foreign.id]);
  });

  test("the banned list leaves out expired, lifted and muted ones and pages by cursor", async () => {
    const open = await impose(user(1), "ban");
    const timed = await impose(user(2), "ban", NOON_MS + 5 * HOUR_MS);
    await impose(user(3), "ban", NOON_MS + HOUR_MS);
    const lifted = await impose(user(4), "ban");
    await impose(user(5), "mute");
    await call({ kind: "lift", id: lifted.id });
    clock.advance({ seconds: 7200 });

    const seen: string[] = [];
    let cursor: string | undefined;
    do {
      const page: SanctionPage = await call({ kind: "banned", limit: 1, cursor });
      expect(page.sanctions.length).toBeLessThanOrEqual(1);
      seen.push(...page.sanctions.map(({ id }) => id));
      cursor = page.nextCursor ?? undefined;
    } while (cursor !== undefined);
    expect(seen.sort()).toEqual([open.id, timed.id].sort());
  });
});

describe("game sanctions: import", () => {
  const imposedAt = NOON_MS - 48 * HOUR_MS;

  test("takes over running, ended and lifted sanctions, each once", async () => {
    const player = user(1);
    const running = { kind: "import", userId: player.id, level: "ban", imposedAt } as const;
    const ended = { ...running, imposedAt: imposedAt - 1, until: NOON_MS - HOUR_MS };
    const lifted = { ...running, imposedAt: imposedAt - 2, liftedAt: NOON_MS - HOUR_MS };
    for (const request of [running, ended, lifted]) {
      expect(await call<string>(request)).toBe("imported");
      expect(await call<string>(request)).toBe("already-there");
    }
    const inForce = await stack.http.queryOk<readonly Sanction[]>(
      "test-staff:query:standing",
      { userId: player.id },
      staff(),
    );
    expect(inForce).toMatchObject([
      { imposedAt, imposedBy: "former-staff", reason: "cheating", until: null },
    ]);
    const { sanctions: history } = await call<SanctionPage>({ kind: "history", userId: player.id });
    expect(history.map((one) => [one.imposedAt, one.until, one.liftedAt, one.liftedBy])).toEqual([
      [imposedAt, null, null, null],
      [imposedAt - 1, NOON_MS - HOUR_MS, null, null],
      [imposedAt - 2, null, NOON_MS - HOUR_MS, "former-staff"],
    ]);
  });

  test("a sanction forgotten with its player stays forgotten on a repeated import", async () => {
    const player = user(1);
    const request = { kind: "import", userId: player.id, level: "ban", imposedAt } as const;
    expect(await call<string>(request)).toBe("imported");
    await gameSanctionDeleteHook(hookCtx(player.id), "delete");

    expect(await call<string>(request)).toBe("forgotten");
    expect((await call<SanctionPage>({ kind: "history", userId: player.id })).sanctions).toEqual(
      [],
    );
  });

  test("a sanction stored under another id is known by player, level and time", async () => {
    const player = user(1);
    const stored = await impose(player, "ban");

    const request = { kind: "import", userId: player.id, level: "ban" } as const;
    expect(await call<string>({ ...request, imposedAt: stored.imposedAt })).toBe("already-there");
    const history = await call<SanctionPage>({ kind: "history", userId: player.id });
    expect(history.sanctions).toHaveLength(1);
  });
});

describe("game sanctions: daily counters", () => {
  test("counts add up and mark the day only above the limit", async () => {
    const player = user(1);
    await report(player, { points: 60 });
    await report(player, { points: 40, rejected: 2 });
    expect((await marked()).days).toEqual([]);
    await report(player, { points: 1 });
    expect((await marked()).days).toEqual([
      {
        userId: player.id,
        day: "2026-03-04",
        counters: { points: 101, rejected: 2 },
        exceeded: ["points"],
        appVersion: null,
      },
    ]);
    // marking never restricts anybody
    expect(await restrictionOf(player)).toMatchObject({ isMuted: false, isBanned: false });
  });

  test("a new day starts at zero", async () => {
    const player = user(1);
    await report(player, { points: 90 });
    clock.set(instant("2026-03-05T00:00:01Z"));
    await report(player, { points: 90 });
    expect((await daysOf(player)).map((one) => [one.day, one.counters["points"]])).toEqual([
      ["2026-03-05", 90],
      ["2026-03-04", 90],
    ]);
    expect((await marked()).days).toEqual([]);
  });

  test("marked days page across days without gaps", async () => {
    for (const number of [1, 2]) await report(user(number), { points: 101 });
    clock.set(instant("2026-03-05T12:00:00Z"));
    await report(user(3), { points: 101 });

    const seen: string[] = [];
    let cursor: string | undefined;
    do {
      const page: MarkedDaysPage = await marked({ limit: 1, cursor });
      seen.push(...page.days.map(({ userId }) => userId));
      cursor = page.nextCursor ?? undefined;
    } while (cursor !== undefined);
    expect(seen).toEqual([user(3).id, user(1).id, user(2).id]);
  });

  test("a version is rare only once another one is common", async () => {
    const rare = () => call<RareAppVersion[]>({ kind: "rare", maxHolders: 2 });
    await report(user(1), { appVersion: "0.0-rebuilt" });
    await report(user(2), { appVersion: "1.0" });
    await report(user(3), { appVersion: "1.0" });
    expect(await rare()).toEqual([]);
    await report(user(4), { appVersion: "1.0" });
    expect(await rare()).toEqual([
      { userId: user(1).id, appVersion: "0.0-rebuilt", day: "2026-03-04" },
    ]);
  });

  test("pruning removes only old days", async () => {
    const player = user(1);
    for (const day of ["2026-02-28", "2026-03-01", "2026-03-04"]) {
      clock.set(instant(`${day}T12:00:00Z`));
      await report(player, { points: 1 });
    }
    await runJob(stack, "game-sanctions:job:prune-days");
    const rows = await selectMany(stack.db, gameSanctionDayTable, { tenantId });
    expect(rows.map((row) => String(row["day"])).sort()).toEqual(["2026-03-01", "2026-03-04"]);
  });

  test("account deletion removes restrictions and counters of that player only", async () => {
    const [leaving, staying] = [user(1), user(2)];
    for (const player of [leaving, staying]) {
      await impose(player, "mute");
      await report(player, { points: 1 });
    }
    const exported = await gameSanctionExportHook(hookCtx(leaving.id));
    expect(exported?.rows).toMatchObject([{ userId: leaving.id, reason: "spam" }]);
    expect(exported?.rows[0]).not.toHaveProperty("imposedBy");

    await gameSanctionDeleteHook(hookCtx(leaving.id), "delete");
    await gameSanctionDayDeleteHook(hookCtx(leaving.id), "delete");
    expect(await gameSanctionExportHook(hookCtx(leaving.id))).toBeNull();
    expect(await gameSanctionDayExportHook(hookCtx(leaving.id))).toBeNull();
    expect(await gameSanctionExportHook(hookCtx(staying.id))).not.toBeNull();
    expect(await gameSanctionDayExportHook(hookCtx(staying.id))).not.toBeNull();
  });
});

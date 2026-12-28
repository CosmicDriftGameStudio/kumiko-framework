import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { createAuthFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/auth-foundation";
import { createComplianceProfilesFeature } from "@cosmicdrift/kumiko-bundled-features/compliance-profiles";
import { createDataRetentionFeature } from "@cosmicdrift/kumiko-bundled-features/data-retention";
import { createSessionsFeature } from "@cosmicdrift/kumiko-bundled-features/sessions";
import { createUserFeature } from "@cosmicdrift/kumiko-bundled-features/user";
import { createUserDataRightsFeature } from "@cosmicdrift/kumiko-bundled-features/user-data-rights";
import { createUserDataRightsDefaultsFeature } from "@cosmicdrift/kumiko-bundled-features/user-data-rights-defaults";
import { createTenantDb, encodeKeysetCursor } from "@cosmicdrift/kumiko-framework/db";
import { type UserDataHookCtx, validateBoot } from "@cosmicdrift/kumiko-framework/engine";
import { createFilesFeature } from "@cosmicdrift/kumiko-framework/files";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { gameGrantsUserDataFeature } from "@cosmicdrift/kumiko-gaming/grants";
import { gameNewsUserDataFeature } from "@cosmicdrift/kumiko-gaming/news";
import { gameSanctionsUserDataFeature } from "@cosmicdrift/kumiko-gaming/sanctions";
import { gameSocialUserDataFeature } from "@cosmicdrift/kumiko-gaming/social";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { communityFeature, grants, news, sanctions, social } from "../feature.ts";
import { communityUserDataFeature, playerDeleteHook, playerExportHook } from "../user-data.ts";

let stack: TestStack;
let tenantCounter = 600;

beforeAll(async () => {
  stack = await setupTestStack({
    features: [social.feature, sanctions.feature, grants.feature, news.feature, communityFeature],
    jobs: { consumerLane: "worker", getActiveTenantIds: async () => [] },
  });
});

afterAll(async () => {
  await stack.cleanup();
});

beforeEach(() => {
  tenantCounter += 1;
});

const user = (number: number, role = "User") =>
  createTestUser({
    id: tenantCounter * 100 + number,
    roles: [role],
    tenantId: testTenantId(tenantCounter),
  });
type User = ReturnType<typeof user>;

// Only players who exist can be asked, blocked or reported.
async function joined<Players extends User[]>(...players: Players) {
  for (const player of players) await write(player, "check-in");
  return players;
}

function write<Data = { outcome: string }>(as: User, handler: string, payload: object = {}) {
  return stack.http.writeOk<Data>(`community:write:${handler}`, payload, as);
}

const setName = (as: User, name: string) => write(as, "set-name", { name });
const report = (as: User, reported: User, reason = "name") =>
  write<{ outcome: { kind: string } }>(as, "report-name", { userId: reported.id, reason });
const staffQuery = <Data>(handler: string) =>
  stack.http.queryOk<Data>(`community:query:${handler}`, {}, user(99, "Staff"));

describe("friends and streaks", () => {
  test("two players become friends", async () => {
    const [one, two] = await joined(user(1), user(2));

    await write(one, "ask-friend", { userId: two.id });
    const accepted = await write(two, "accept-friend", { userId: one.id });

    expect(accepted.outcome).toBe("befriended");
  });

  test("a blocked player cannot ask to be friends", async () => {
    const [one, blocked] = await joined(user(1), user(2));
    await write(one, "block", { userId: blocked.id });

    expect((await write(blocked, "ask-friend", { userId: one.id })).outcome).toBe("unavailable");
  });

  test("an account that never joined cannot be asked to be a friend", async () => {
    const [one] = await joined(user(1));

    expect((await write(one, "ask-friend", { userId: user(2).id })).outcome).toBe("unavailable");
  });

  test("a second check-in on the same day does not lengthen the streak", async () => {
    const one = user(1);
    const checkIn = () => write<{ kind: string; days: number }>(one, "check-in");

    expect(await checkIn()).toEqual({ kind: "started", days: 1 });
    expect(await checkIn()).toEqual({ kind: "already-counted", days: 1 });
  });
});

describe("names and reports", () => {
  test("a name is stored cleaned, and many emoji fit the column", async () => {
    const [reporter, spaced, foxes] = await joined(user(1), user(2), user(3));
    const emojiName = "\u{1F98A}".repeat(24);
    expect((await setName(spaced, "  Night Watch  ")).outcome).toBe("saved");
    expect((await setName(foxes, emojiName)).outcome).toBe("saved");

    await report(reporter, spaced);
    await report(reporter, foxes);
    await stack.drainJobs();

    const { reports } = await staffQuery<{ reports: object[] }>("open-reports");
    expect(reports).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ reportedId: spaced.id, evidence: "Night Watch" }),
        expect.objectContaining({ reportedId: foxes.id, evidence: emojiName }),
      ]),
    );
  });

  test("a reported name reaches the staff with the stored text", async () => {
    const [reporter, reported] = await joined(user(1), user(2));
    await setName(reported, "Night Watch");

    expect((await report(reporter, reported, "insult")).outcome).toEqual({ kind: "reported" });

    await stack.drainJobs();
    expect((await staffQuery<{ players: object[] }>("reported-players")).players).toMatchObject([
      { reportedId: reported.id, reportCount: 1, marks: ["needs-staff"] },
    ]);
    expect((await staffQuery<{ reports: object[] }>("open-reports")).reports).toMatchObject([
      { reportedId: reported.id, evidence: "Night Watch", outcome: "open" },
    ]);
  });

  test("the pre-check decides all open reports about a player only when every one is clear", async () => {
    const [first, second, spammer, mixed] = await joined(user(1), user(2), user(3), user(4));
    await setName(spammer, "Free coins here");
    await setName(mixed, "Night Watch");
    await report(first, mixed);
    await setName(mixed, "Free coins here");
    await report(second, mixed);
    await report(first, spammer);
    await report(second, spammer);
    await stack.drainJobs();

    const open = await staffQuery<{ reports: { reportedId: string }[] }>("open-reports");

    expect(open.reports.map((one) => one.reportedId)).toEqual([mixed.id, mixed.id]);

    const pastTheLast = encodeKeysetCursor("9999-01-01T00:00:00Z", crypto.randomUUID());
    const next = await stack.http.queryOk<{ reports: object[] }>(
      "community:query:open-reports",
      { cursor: pastTheLast },
      user(99, "Staff"),
    );
    expect(next.reports).toEqual([]);
  });
});

describe("sanctions", () => {
  test("a banned player may not rename, check in or collect a gift", async () => {
    const cheater = user(1);

    await write(user(99, "Staff"), "ban-player", { userId: cheater.id, reason: "cheating" });

    for (const [handler, payload] of [
      ["set-name", { name: "Night Watch" }],
      ["check-in", {}],
      ["collect-news-gift", { id: crypto.randomUUID() }],
    ] as const) {
      const refused = await stack.http.writeErr(`community:write:${handler}`, payload, cheater);
      expect(refused).toMatchObject({ httpStatus: 422, details: { reason: "player_banned" } });
    }
  });

  test("a day over the limit is listed for the staff and bans nobody", async () => {
    const player = user(1);
    for (let attempt = 0; attempt < 6; attempt += 1) {
      expect((await setName(player, "x")).outcome).toBe("refused");
    }

    const unusual = await staffQuery<{ days: { userId: string }[] }>("unusual-days");

    expect(unusual.days.map((day) => day.userId)).toEqual([player.id]);
    expect((await setName(player, "Night Watch")).outcome).toBe("saved");
  });
});

describe("news with gifts", () => {
  test("a draft is unseen, the approved news is read and its gift given once", async () => {
    const [staff, one] = [user(99, "Staff"), user(1)];
    const newsOf = (language: string) =>
      stack.http.queryOk<object[]>("community:query:news", { language }, one);
    const { id } = await write<{ outcome: string; id: string }>(staff, "write-news", {
      texts: { en: { title: "New hall", text: "It is open." } },
      gift: { coins: 50 },
      publishAt: 0,
      endsAt: Date.UTC(2100, 0, 1),
    });
    expect(await newsOf("en")).toEqual([]);

    expect((await write(staff, "approve-news", { id })).outcome).toBe("approved");
    await write(one, "read-news", { ids: [id] });

    expect(await newsOf("de")).toMatchObject([
      { id, title: "New hall", isRead: true, gift: { content: { coins: 50 }, isCollected: false } },
    ]);
    expect((await write(one, "collect-news-gift", { id })).outcome).toBe("given");
    expect((await write(one, "collect-news-gift", { id })).outcome).toBe("already-given");
    expect(await newsOf("en")).toMatchObject([{ gift: { isCollected: true } }]);
  });
});

describe("user data rights", () => {
  const hookCtx = (player: User): UserDataHookCtx => ({
    db: createTenantDb({ db: stack.db, tenantId: player.tenantId, mode: "tenant" }),
    registry: stack.registry,
    tenantId: player.tenantId,
    userId: String(player.id),
  });

  test("the boot check accepts the recipe next to user-data-rights", () => {
    expect(() =>
      validateBoot([
        createUserFeature(),
        createAuthFoundationFeature(),
        createSessionsFeature(),
        createDataRetentionFeature(),
        createComplianceProfilesFeature(),
        createFilesFeature(),
        createUserDataRightsFeature(),
        social.feature,
        sanctions.feature,
        grants.feature,
        news.feature,
        communityFeature,
        gameGrantsUserDataFeature,
        gameNewsUserDataFeature,
        gameSocialUserDataFeature,
        gameSanctionsUserDataFeature,
        createUserDataRightsDefaultsFeature(),
        communityUserDataFeature,
      ]),
    ).not.toThrow();
  });

  test("name and streak are exported, and gone after the deletion", async () => {
    const [one, other] = await joined(user(1), user(2));
    await setName(one, "Nightowl");

    const exported = await playerExportHook(hookCtx(one));
    expect(exported?.rows).toEqual([{ name: "Nightowl", streak: expect.anything() }]);

    await playerDeleteHook(hookCtx(one), "delete");

    expect(await playerExportHook(hookCtx(one))).toBeNull();
    expect(await playerExportHook(hookCtx(other))).not.toBeNull();
  });
});

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { createTenantDb, executeRawQuery } from "@cosmicdrift/kumiko-framework/db";
import {
  defineFeature,
  defineWriteHandler,
  type UserDataHookCtx,
} from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { getTemporal } from "@cosmicdrift/kumiko-framework/time";
import { createManualClock, waitFor } from "@cosmicdrift/kumiko-testing/helpers";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { createGameGrants, type GrantPage } from "../../grants/game-grants.ts";
import {
  createGameNews,
  type NewsDraft,
  type NewsEntry,
  type NewsPage,
  type VisibleNews,
} from "../game-news.ts";
import {
  gameNewsApprovalDeleteHook,
  gameNewsApprovalExportHook,
  gameNewsReadDeleteHook,
  gameNewsReadExportHook,
} from "../user-data-feature.ts";

const itemSchema = z.object({ item: z.string(), count: z.number().int() });
const giftSchema = z.array(itemSchema);
type Gift = z.infer<typeof giftSchema>;
const extraSchema = z.object({ image: z.string() });
type Extra = z.infer<typeof extraSchema>;

const grants = createGameGrants({ content: z.object({ items: giftSchema }) });
const news = createGameNews({
  grants,
  languages: ["de", "fr"],
  gift: { schema: giftSchema, grantOf: (items) => ({ items }) },
  extra: extraSchema,
});

const open = { openToAll: { reason: "test handler of the news" } };
const textSchema = z.object({ title: z.string(), text: z.string() });
const draftSchema = z.object({
  texts: z.object({ en: textSchema, de: textSchema.optional(), fr: textSchema.optional() }),
  extra: extraSchema,
  gift: giftSchema.nullable().optional(),
  publishAt: z.number(),
  endsAt: z.number(),
});
type Draft = NewsDraft<Gift, Extra, "de" | "fr">;

const callSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("write"), draft: draftSchema }),
  z.object({ kind: z.literal("rewrite"), id: z.string(), draft: draftSchema }),
  z.object({ kind: z.enum(["approve", "remove", "get"]), id: z.string() }),
  z.object({
    kind: z.literal("list"),
    limit: z.number().optional(),
    cursor: z.string().optional(),
  }),
  z.object({ kind: z.literal("visible"), language: z.string(), userId: z.string().optional() }),
  z.object({ kind: z.literal("collect"), userId: z.string(), id: z.string() }),
  z.object({ kind: z.literal("markRead"), userId: z.string(), ids: z.array(z.string()) }),
  z.object({ kind: z.enum(["grantsOf", "forget"]), userId: z.string() }),
]);
type Call = z.infer<typeof callSchema>;

// Keeps the transaction of the next call of this kind open, so that another one meets it uncommitted.
let heldCall: { kind: Call["kind"]; reached: () => void; released: Promise<void> } | undefined;

const gameFeature = defineFeature("test-news", (r) => {
  r.writeHandler(
    defineWriteHandler({
      name: "call",
      schema: z.object({ call: callSchema }),
      access: open,
      description: "Calls one function of the news.",
      // the framework refuses to delete or erase from a handler that does not declare this
      agent: { expose: false, risk: "high" },
      handler: async (event, ctx) => {
        const call = event.payload.call;
        const run = async (): Promise<unknown> => {
          switch (call.kind) {
            case "write":
              return news.write(ctx, call.draft);
            case "rewrite":
              return news.rewrite(ctx, call.id, call.draft);
            case "approve":
              return news.approve(ctx, call.id);
            case "remove":
              return news.remove(ctx, call.id);
            case "get":
              return news.get(ctx, call.id);
            case "list":
              return news.list(ctx, call);
            case "visible":
              return news.visible(ctx, call);
            case "collect":
              return news.collect(ctx, call.userId, call.id);
            case "markRead":
              return news.markRead(ctx, call.userId, call.ids);
            case "forget":
              return news.forget(ctx, call.userId);
            case "grantsOf":
              return grants.list(ctx, { userId: call.userId });
          }
        };
        const value = (await run()) ?? null;
        const hold = heldCall;
        if (hold?.kind === call.kind) {
          heldCall = undefined;
          hold.reached();
          await hold.released;
        }
        return { isSuccess: true as const, data: { value } };
      },
    }),
  );
});

const instant = (iso: string) => getTemporal().Instant.from(iso);
const ms = (iso: string) => instant(iso).epochMilliseconds;
const NOON = "2026-03-04T12:00:00Z";
const START = ms("2026-03-01T00:00:00Z");
const END = ms("2026-04-01T00:00:00Z");
const clock = createManualClock(instant(NOON));

let stack: TestStack;
let tenantCounter = 2400;
let tenantId = testTenantId(tenantCounter);

beforeAll(async () => {
  stack = await setupTestStack({
    features: [grants.feature, news.feature, gameFeature],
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
const staff = () => user(99);

async function call<Value>(request: Call, as = staff()): Promise<Value> {
  const data = await stack.http.writeOk<{ readonly value: Value }>(
    "test-news:write:call",
    { call: request },
    as,
  );
  return data.value;
}

const coins: Gift = [
  { item: "coins", count: 5 },
  { item: "gems", count: 2 },
];
const draftOf = (changes: Partial<Draft> = {}): Draft => ({
  texts: { en: { title: "New hall", text: "It is open." } },
  extra: { image: "hall" },
  publishAt: START,
  endsAt: END,
  ...changes,
});

type Outcome = { readonly outcome: string; readonly id: string };
const write = (changes: Partial<Draft> = {}) =>
  call<Outcome>({ kind: "write", draft: draftOf(changes) });
const rewrite = async (id: string, changes: Partial<Draft> = {}) =>
  (await call<Outcome>({ kind: "rewrite", id, draft: draftOf(changes) })).outcome;
const approve = async (id: string) => (await call<Outcome>({ kind: "approve", id })).outcome;
const remove = async (id: string) => (await call<Outcome>({ kind: "remove", id })).outcome;
async function publish(changes: Partial<Draft> = {}): Promise<string> {
  const { id } = await write(changes);
  expect(await approve(id)).toBe("approved");
  return id;
}
const visible = (language = "en", userId?: string) =>
  call<VisibleNews<Gift, Extra>[]>({ kind: "visible", language, userId });
const visibleIds = async () => (await visible()).map(({ id }) => id);
const collect = async (userId: string, id: string) =>
  (await call<Outcome>({ kind: "collect", userId, id })).outcome;
const markRead = (userId: string, ids: string[]) => call<null>({ kind: "markRead", userId, ids });
const list = (page: { limit?: number; cursor?: string } = {}) =>
  call<NewsPage<Gift, Extra>>({ kind: "list", ...page });
const get = (id: string) => call<NewsEntry<Gift, Extra> | null>({ kind: "get", id });
const grantsOf = async (userId: string) =>
  (await call<GrantPage<{ items: Gift }>>({ kind: "grantsOf", userId })).grants;

const hookCtx = (userId: string): UserDataHookCtx => ({
  db: createTenantDb({ db: stack.db, tenantId, mode: "tenant" }),
  registry: stack.registry,
  tenantId,
  userId,
});

describe("game news", () => {
  test("a draft is unseen, may be unfinished and is rewritten freely until approved", async () => {
    const { id } = await write({ texts: { en: { title: "  ", text: "" } } });
    expect(await visible()).toEqual([]);
    expect(await approve(id)).toBe("incomplete");
    const changes = { gift: coins, publishAt: START + 1, endsAt: END + 1 };
    expect(await rewrite(id, changes)).toBe("rewritten");
    expect((await list()).entries).toMatchObject([{ id, state: "draft", approvedAt: null }]);
    expect(await rewrite(id, { gift: null })).toBe("rewritten");
    expect((await list()).entries).toMatchObject([{ gift: null, publishAt: START }]);
    expect(await approve(id)).toBe("approved");
    expect(await approve(id)).toBe("not-a-draft");
    expect(await visible()).toEqual([
      {
        id,
        title: "New hall",
        text: "It is open.",
        extra: { image: "hall" },
        publishAt: START,
        endsAt: END,
        gift: null,
        isRead: false,
      },
    ]);
  });

  test("each language gets its text, every other one English", async () => {
    await publish({
      texts: {
        en: { title: "Hall", text: "Open." },
        de: { title: " Saal ", text: "Offen." },
        fr: { title: "", text: " " },
      },
    });
    expect(await visible("de")).toMatchObject([{ title: "Saal", text: "Offen." }]);
    for (const language of ["en", "fr", "ja", "constructor"]) {
      expect(await visible(language)).toMatchObject([{ title: "Hall", text: "Open." }]);
    }
  });

  test.each([
    ["a half filled language", { title: "Hall", text: "Open." }, { title: "Saal", text: "" }],
    ["missing English", { title: "", text: "" }, { title: "Saal", text: "Offen." }],
  ])("%s blocks the approval", async (_name, en, de) => {
    const { id } = await write({ texts: { en, de } });
    expect(await approve(id)).toBe("incomplete");
  });

  test("shows from publishAt on and is gone from endsAt on", async () => {
    const publishAt = ms("2026-03-05T08:00:00Z");
    const endsAt = ms("2026-03-05T09:00:00Z");
    const id = await publish({ publishAt, endsAt, gift: coins });
    const player = user(1).id;
    const at = (moment: number) => clock.set(getTemporal().Instant.fromEpochMilliseconds(moment));
    const seenAt = async (moment: number) => {
      at(moment);
      return [await visibleIds(), (await list()).entries[0]?.state];
    };
    expect(await seenAt(publishAt - 1)).toEqual([[], "scheduled"]);
    expect(await collect(player, id)).toBe("gone");
    expect(await seenAt(publishAt)).toEqual([[id], "live"]);
    expect(await seenAt(endsAt - 1)).toEqual([[id], "live"]);
    expect(await seenAt(endsAt)).toEqual([[], "ended"]);
    expect(await collect(player, id)).toBe("gone");
    expect(await grantsOf(player)).toEqual([]);
  });

  test("a draft whose period is over stays a draft until it gets a new one", async () => {
    const { id } = await write({ endsAt: ms(NOON) });
    expect(await approve(id)).toBe("already-ended");
    expect(await rewrite(id, { endsAt: END })).toBe("rewritten");
    expect(await approve(id)).toBe("approved");
    expect(await visibleIds()).toEqual([id]);
  });

  test("refuses a period that ends before it starts", async () => {
    expect((await write({ endsAt: START })).outcome).toBe("ends-before-it-starts");
    const { id } = await write();
    expect(await rewrite(id, { endsAt: START - 1 })).toBe("ends-before-it-starts");
  });

  test.each<[string, Partial<Draft>]>([
    ["another gift", { gift: [{ item: "coins", count: 500 }] }],
    ["no gift", { gift: null }],
    ["another start", { gift: coins, publishAt: START + 1 }],
    ["another end", { gift: coins, endsAt: END + 1 }],
  ])("%s is refused after the approval", async (_name, changes) => {
    const id = await publish({ gift: coins });
    const before = (await list()).entries;
    expect(await rewrite(id, changes)).toBe("fixed-since-approval");
    expect((await list()).entries).toEqual(before);
  });

  test("texts and extra change after the approval, and no second gift arises", async () => {
    const id = await publish({ gift: coins });
    const player = user(1).id;
    expect(await collect(player, id)).toBe("given");
    const half = { en: { title: "Hall", text: "" } };
    expect(await rewrite(id, { gift: coins, texts: half })).toBe("incomplete");
    const texts = { en: { title: "New hall!", text: "It is open now." } };
    expect(await rewrite(id, { gift: coins, texts, extra: { image: "door" } })).toBe("rewritten");
    expect(await visible("en", player)).toMatchObject([
      { title: "New hall!", extra: { image: "door" }, gift: { content: coins, isCollected: true } },
    ]);
    expect(await collect(player, id)).toBe("already-given");
    expect(await grantsOf(player)).toHaveLength(1);
  });

  test("a gift is collected once per player, also in parallel and across languages", async () => {
    const id = await publish({
      gift: coins,
      texts: { en: { title: "Hall", text: "Open." }, de: { title: "Saal", text: "Offen." } },
    });
    const player = user(1).id;
    expect(await visible("de", player)).toMatchObject([
      { gift: { content: coins, isCollected: false } },
    ]);
    const outcomes = await Promise.all([1, 2, 3].map(() => collect(player, id)));
    expect(outcomes.sort()).toEqual(["already-given", "already-given", "given"]);
    for (const language of ["de", "en"]) {
      expect(await visible(language, player)).toMatchObject([{ gift: { isCollected: true } }]);
    }
    expect(await visible()).toMatchObject([{ gift: { isCollected: false } }]);
    expect(await grantsOf(player)).toMatchObject([
      { source: `news:${id}`, content: { items: coins } },
    ]);
  });

  test("there is nothing to collect from a draft, a removed entry or one without a gift", async () => {
    const player = user(1).id;
    const draft = await write({ gift: coins });
    const plain = await publish();
    const removed = await publish({ gift: coins });
    expect(await remove(removed)).toBe("removed");
    for (const id of [draft.id, plain, removed, "no-id", crypto.randomUUID()]) {
      expect(await collect(player, id)).toBe("gone");
    }
    expect(await grantsOf(player)).toEqual([]);
  });

  test("an id in another spelling is the same entry", async () => {
    const id = await publish({ gift: coins });
    const player = user(1).id;
    const loud = id.toUpperCase();
    expect(loud).not.toBe(id);
    expect(await collect(player, loud)).toBe("given");
    expect(await collect(player, id)).toBe("already-given");
    await Promise.all([markRead(player, [loud]), markRead(player, [id, loud])]);
    expect(await grantsOf(player)).toHaveLength(1);
    expect(await get(loud)).toMatchObject({ id, readCount: 1, collectedCount: 1 });
  });

  test("removing an entry leaves what players collected", async () => {
    const id = await publish({ gift: coins });
    const player = user(1).id;
    expect(await collect(player, id)).toBe("given");
    expect(await remove(id)).toBe("removed");
    expect(await remove(id)).toBe("unknown");
    expect(await rewrite(id)).toBe("unknown");
    expect(await approve(id)).toBe("unknown");
    expect((await list()).entries).toEqual([]);
    expect(await grantsOf(player)).toHaveLength(1);
  });

  test("at most three run at the same moment, an overlap of minutes included", async () => {
    clock.set(instant("2026-03-03T12:00:00Z"));
    const day = (from: string, to: string) => ({ publishAt: ms(from), endsAt: ms(to) });
    const morning = day("2026-03-04T00:00:00Z", "2026-03-04T12:30:00Z");
    for (let index = 0; index < 3; index += 1) await publish(morning);
    const overlapping = await write(day("2026-03-04T12:29:00Z", "2026-03-05T00:00:00Z"));
    expect(await approve(overlapping.id)).toBe("too-many");
    const after = day("2026-03-04T12:30:00Z", "2026-03-05T00:00:00Z");
    await publish(after);
    await publish(day("2026-03-03T00:00:00Z", "2026-03-04T00:00:00Z"));
    // never more than two of these at one moment, though three overlap the last
    await publish(day("2026-03-10T00:00:00Z", "2026-03-11T00:00:00Z"));
    await publish(day("2026-03-11T00:00:00Z", "2026-03-12T00:00:00Z"));
    await publish(day("2026-03-12T00:00:00Z", "2026-03-13T00:00:00Z"));
    await publish(day("2026-03-10T00:00:00Z", "2026-03-13T00:00:00Z"));
    await publish(day("2026-03-10T00:00:00Z", "2026-03-13T00:00:00Z"));
    clock.set(instant(NOON));
    expect(await visible()).toHaveLength(3);
  });

  test("entries that ended take no place from a draft that starts in the past", async () => {
    clock.set(instant("2026-03-02T00:00:00Z"));
    const past = { publishAt: ms("2026-03-02T00:00:00Z"), endsAt: ms("2026-03-03T00:00:00Z") };
    for (let index = 0; index < 3; index += 1) await publish(past);
    clock.set(instant(NOON));
    const late = await write({ ...past, endsAt: ms("2026-03-05T00:00:00Z") });
    expect(await approve(late.id)).toBe("approved");
  });

  test("two approvals at once cannot pass the limit", async () => {
    await publish();
    await publish();
    const third = await write();
    const fourth = await write();
    const reached = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    heldCall = { kind: "approve", reached: reached.resolve, released: release.promise };
    const first = approve(third.id);
    await reached.promise;
    let isSecondDone = false;
    const second = approve(fourth.id).finally(() => {
      isSecondDone = true;
    });
    await waitFor(async () => {
      const waiting = await executeRawQuery(
        stack.db,
        "SELECT 1 FROM pg_locks WHERE locktype = 'advisory' AND NOT granted AND classid::bigint = $1",
        [0x67_6e_77_73],
      );
      return isSecondDone || waiting.length > 0;
    });
    release.resolve();
    expect([await first, await second]).toEqual(["approved", "too-many"]);
  });

  test("reading is counted once per player, only for running entries", async () => {
    const id = await publish({ gift: coins });
    const draft = await write();
    const later = await publish({ publishAt: ms("2026-03-20T00:00:00Z") });
    const [first, second] = [user(1).id, user(2).id];
    const ids = [id, id, draft.id, later, "no-id"];
    await Promise.all([1, 2, 3].map(() => markRead(first, ids)));
    await markRead(first, ids);
    await markRead(second, [id]);
    await markRead(second, []);
    await collect(first, id);
    const counts = async () =>
      new Map(
        (await list()).entries.map((entry) => [entry.id, [entry.readCount, entry.collectedCount]]),
      );
    expect(await counts()).toEqual(
      new Map([
        [id, [2, 1]],
        [draft.id, [0, 0]],
        [later, [0, 0]],
      ]),
    );
    const listed = (await list()).entries.find((entry) => entry.id === id);
    expect(await get(id)).toEqual(listed ?? null);
    expect(await get("no-id")).toBeNull();
    expect(await visible("en", first)).toMatchObject([{ id, isRead: true }]);
    expect(await visible("en", user(3).id)).toMatchObject([{ isRead: false }]);

    await call({ kind: "forget", userId: first });
    expect(await visible("en", first)).toMatchObject([{ isRead: false }]);
    expect((await counts()).get(id)).toEqual([1, 1]);
  });

  test("export and erasure cover only the player's bookmarks of this tenant", async () => {
    const id = await publish();
    const [player, other] = [user(1).id, user(2).id];
    await markRead(player, [id]);
    await markRead(other, [id]);
    const home = hookCtx(player);
    tenantCounter += 500;
    tenantId = testTenantId(tenantCounter);
    const foreignId = await publish();
    await markRead(player, [foreignId]);
    const foreign = hookCtx(player);
    tenantCounter -= 500;
    tenantId = testTenantId(tenantCounter);

    const exported = await gameNewsReadExportHook(home);
    expect(exported?.rows).toHaveLength(1);
    expect(exported?.rows[0]).toMatchObject({ userId: player, newsId: id });

    await gameNewsReadDeleteHook(home, "delete");
    expect(await gameNewsReadExportHook(home)).toBeNull();
    expect((await gameNewsReadExportHook(hookCtx(other)))?.rows).toHaveLength(1);
    expect((await gameNewsReadExportHook(foreign))?.rows).toHaveLength(1);
    expect((await list()).entries).toMatchObject([{ id, readCount: 1 }]);
  });

  test("erasing who approved keeps the entry and drops only the reference", async () => {
    const id = await publish();
    const approver = hookCtx(staff().id);
    expect((await gameNewsApprovalExportHook(approver))?.rows).toMatchObject([{ id }]);
    expect(await gameNewsApprovalExportHook(hookCtx(user(1).id))).toBeNull();

    await gameNewsApprovalDeleteHook(approver, "delete");
    expect(await gameNewsApprovalExportHook(approver)).toBeNull();
    expect(await visibleIds()).toEqual([id]);
  });

  test("lists every entry page by page, the latest publishAt first", async () => {
    const early = await write({ publishAt: START - 2 });
    const late = await write({ publishAt: START + 2 });
    const middle = await write();
    const first = await list({ limit: 2 });
    const second = await list({ limit: 2, cursor: first.nextCursor ?? undefined });
    expect([...first.entries, ...second.entries].map(({ id }) => id)).toEqual([
      late.id,
      middle.id,
      early.id,
    ]);
    expect(second.nextCursor).toBeNull();
  });

  test("another tenant sees, changes and collects nothing", async () => {
    const id = await publish({ gift: coins });
    tenantCounter += 500;
    tenantId = testTenantId(tenantCounter);
    const stranger = user(1).id;
    expect(await visible()).toEqual([]);
    expect((await list()).entries).toEqual([]);
    expect(await collect(stranger, id)).toBe("gone");
    await markRead(stranger, [id]);
    expect(await gameNewsReadExportHook(hookCtx(stranger))).toBeNull();
    expect(await get(id)).toBeNull();
    expect(await rewrite(id)).toBe("unknown");
    expect(await remove(id)).toBe("unknown");
    tenantCounter -= 500;
    tenantId = testTenantId(tenantCounter);
    expect((await list()).entries).toMatchObject([{ id, readCount: 0 }]);
  });
});

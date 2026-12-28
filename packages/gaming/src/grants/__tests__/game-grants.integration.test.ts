import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { createTenantDb, executeRawQuery } from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  defineFeature,
  defineWriteHandler,
  SYSTEM_TENANT_ID,
  type UserDataHookCtx,
} from "@cosmicdrift/kumiko-framework/engine";
import { UnprocessableError, writeFailure } from "@cosmicdrift/kumiko-framework/errors";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { waitFor } from "@cosmicdrift/kumiko-testing/helpers";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { MAX_GRANT_SOURCE_LENGTH, PurchaseEnvironments, PurchaseStates } from "../entity.ts";
import { createGameGrants, type GrantPage, type GrantRecord } from "../game-grants.ts";
import { type PurchasePage, purchaseSource } from "../purchases.ts";
import { purchaseIdOf } from "../receipts.ts";
import {
  gameGrantDeleteHook,
  gameGrantExportHook,
  gameReceiptDeleteHook,
  gameReceiptExportHook,
} from "../user-data-feature.ts";

const grants = createGameGrants({ content: z.object({ coins: z.number().int() }) });

const open = { openToAll: { reason: "test handler acting on the caller's own grants" } };
const sourceSchema = z.object({ source: z.string().min(1) });

const staffCallSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("give"),
    userId: z.string(),
    source: z.string(),
    coins: z.number(),
  }),
  z.object({
    kind: z.literal("purchase"),
    userId: z.string(),
    receipt: z.string(),
    coins: z.number(),
  }),
  z.object({
    kind: z.literal("import"),
    userId: z.string(),
    source: z.string(),
    claimedAt: z.number().optional(),
  }),
  z.object({ kind: z.literal("refund"), receipt: z.string() }),
  z.object({
    kind: z.enum([
      "join",
      "join-without-limit",
      "move",
      "note",
      "note-old",
      "detailed-alias",
      "join-alias",
      "detailed",
      "refund-by-id",
    ]),
    userId: z.string(),
    receipt: z.string(),
  }),
  z.object({
    kind: z.literal("purchases"),
    limit: z.number().optional(),
    cursor: z.string().optional(),
    userId: z.string().optional(),
    state: z.enum(PurchaseStates).optional(),
    productId: z.string().optional(),
    environment: z.enum(PurchaseEnvironments).optional(),
    from: z.number().optional(),
    to: z.number().optional(),
    oldestFirst: z.boolean().optional(),
  }),
  z.object({
    kind: z.literal("import-unowned"),
    receipt: z.string(),
    givenAt: z.number().optional(),
    productId: z.string().optional(),
    isTest: z.boolean().optional(),
  }),
  z.object({ kind: z.literal("assign"), userId: z.string(), purchaseId: z.string() }),
  z.object({
    kind: z.literal("import-old"),
    userId: z.string(),
    refundedAt: z.number().optional(),
  }),
  z.object({ kind: z.literal("reverse"), receipt: z.string() }),
  z.object({
    kind: z.literal("list"),
    userId: z.string().optional(),
    sourcePrefix: z.string().optional(),
    limit: z.number().optional(),
    cursor: z.string().optional(),
  }),
  z.object({ kind: z.literal("swap"), first: z.string(), second: z.string(), prefix: z.string() }),
]);
type StaffCall = z.infer<typeof staffCallSchema>;

const details = {
  platform: "ios",
  productId: "coins_100",
  transactionId: "tx-1",
  // past 32 bits, as large amounts in some currencies are
  price: { milliunits: 3_000_000_000, currency: "VND" },
} as const;

// Keeps the transaction of the next call of this kind open, so that another one meets it uncommitted.
let heldCall: { kind: StaffCall["kind"]; reached: () => void; released: Promise<void> } | undefined;

const gameFeature = defineFeature("test-game", (r) => {
  r.writeHandler(
    defineWriteHandler({
      name: "reward",
      schema: sourceSchema.extend({ isFailing: z.boolean().optional() }),
      access: open,
      description: "Gives the caller a reward.",
      agent: { expose: false },
      handler: async (event, ctx) => {
        const { source, isFailing } = event.payload;
        const outcome = await grants.give(ctx, event.user.id, source, { coins: 5 });
        if (isFailing) return writeFailure(new UnprocessableError("test_failure"));
        const isGiven = await grants.isGiven(ctx, event.user.id, source);
        return { isSuccess: true as const, data: { outcome, isGiven } };
      },
    }),
  );
  r.writeHandler(
    defineWriteHandler({
      name: "staff",
      schema: z.object({ call: staffCallSchema }),
      access: open,
      description: "Calls one function of the grants for any player.",
      agent: { expose: false },
      handler: async (event, ctx) => {
        const call = event.payload.call;
        const run = async (): Promise<unknown> => {
          switch (call.kind) {
            case "give":
              return grants.give(ctx, call.userId, call.source, { coins: call.coins });
            case "purchase":
              return grants.givePurchase(ctx, call.userId, call.receipt, { coins: call.coins });
            case "import": {
              const { userId, source, claimedAt } = call;
              const state =
                claimedAt === undefined
                  ? { status: "waiting" as const }
                  : { status: "claimed" as const, claimedAt };
              return grants.importGrant(ctx, { userId, source, content: { coins: 7 }, ...state });
            }
            case "refund":
              return grants.refundPurchase(ctx, call.receipt);
            case "join":
              return grants.joinPurchase(
                ctx,
                call.userId,
                call.receipt,
                { coins: 1 },
                {
                  maxAccounts: 2,
                },
              );
            case "join-without-limit":
              return grants.joinPurchase(
                ctx,
                call.userId,
                call.receipt,
                { coins: 1 },
                { maxAccounts: 0 },
              );
            case "move":
              return grants.movePurchase(ctx, call.userId, call.receipt, { coins: 2 });
            case "note":
              return grants.notePurchase(ctx, call.receipt, { platform: "android" });
            case "note-old":
              return grants.notePurchase(ctx, call.receipt, { transactionId: "GPA.order-old" });
            case "detailed-alias":
              return grants.givePurchase(ctx, call.userId, call.receipt, { coins: 100 }, details);
            case "join-alias":
              return grants.joinPurchase(
                ctx,
                call.userId,
                call.receipt,
                { coins: 1 },
                { maxAccounts: 2, details },
              );
            case "detailed":
              return grants.givePurchase(ctx, call.userId, call.receipt, { coins: 100 }, details);
            case "refund-by-id":
              return grants.refundPurchase(ctx, call.receipt, { transactionId: "GPA.order-old" });
            case "purchases":
              return grants.purchases(ctx, call);
            case "import-old":
              return grants.importGrant(ctx, {
                userId: call.userId,
                source: purchaseSource("android:GPA.order-old"),
                content: { coins: 7 },
                status: "claimed",
                claimedAt: Date.UTC(2025, 0, 1),
                purchase: { platform: "android", transactionId: "GPA.order-old" },
                ...(call.refundedAt !== undefined && { refundedAt: call.refundedAt }),
              });
            case "import-unowned": {
              const { receipt, givenAt, productId, isTest } = call;
              return grants.importGrant(ctx, {
                source: purchaseSource(receipt),
                content: { coins: 7 },
                status: "waiting",
                ...(givenAt !== undefined && { givenAt }),
                purchase: {
                  ...(productId !== undefined && { productId }),
                  environment: isTest ? "sandbox" : "production",
                  purchaseKind: isTest ? "test" : "regular",
                },
              });
            }
            case "assign":
              return grants.assignPurchase(ctx, call.userId, call.purchaseId, { coins: 9 });
            case "reverse":
              return grants.reverseRefund(ctx, call.receipt);
            case "list":
              return grants.list(ctx, call);
            case "swap":
              return grants.swap(ctx, call.first, call.second, call.prefix);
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
  r.writeHandler(
    defineWriteHandler({
      name: "erase",
      schema: z.object({ userId: z.string() }),
      access: open,
      description: "Erases one player's grants.",
      // the framework refuses to erase from a handler that does not declare this
      agent: { expose: false, risk: "high" },
      handler: async (event, ctx) => {
        await grants.forget(ctx, event.payload.userId);
        return { isSuccess: true as const, data: {} };
      },
    }),
  );
  r.writeHandler(
    defineWriteHandler({
      name: "peek",
      schema: z.object({}),
      access: open,
      description: "Shows the caller's waiting grants.",
      agent: { expose: false },
      handler: async (event, ctx) => ({
        isSuccess: true as const,
        data: { waiting: await grants.waiting(ctx, event.user.id) },
      }),
    }),
  );
  r.writeHandler(
    defineWriteHandler({
      name: "claim",
      schema: z.object({}),
      access: open,
      description: "Claims the caller's grants.",
      agent: { expose: false },
      handler: async (_event, ctx) => ({
        isSuccess: true as const,
        data: { claimed: await grants.claim(ctx) },
      }),
    }),
  );
  r.writeHandler(
    defineWriteHandler({
      name: "withdraw",
      schema: sourceSchema,
      access: open,
      description: "Withdraws one of the caller's grants.",
      agent: { expose: false },
      handler: async (event, ctx) => ({
        isSuccess: true as const,
        data: await grants.withdraw(ctx, event.user.id, event.payload.source),
      }),
    }),
  );
});

const Handlers = {
  reward: "test-game:write:reward",
  peek: "test-game:write:peek",
  claim: "test-game:write:claim",
  withdraw: "test-game:write:withdraw",
  staff: "test-game:write:staff",
  erase: "test-game:write:erase",
} as const;

let stack: TestStack;
let tenantCounter = 800;
let tenantId = testTenantId(tenantCounter);
let player = createTestUser({ id: 8001, roles: ["User"], tenantId });
let other = createTestUser({ id: 8002, roles: ["User"], tenantId });

beforeAll(async () => {
  stack = await setupTestStack({ features: [grants.feature, gameFeature] });
});

afterAll(async () => {
  await stack.cleanup();
});

beforeEach(() => {
  tenantCounter += 1;
  tenantId = testTenantId(tenantCounter);
  player = createTestUser({ id: tenantCounter * 10 + 1, roles: ["User"], tenantId });
  other = createTestUser({ id: tenantCounter * 10 + 2, roles: ["User"], tenantId });
});

const reward = (source: string, user = player) =>
  stack.http.writeOk(Handlers.reward, { source }, user);
const claim = (user = player) => stack.http.writeOk(Handlers.claim, {}, user);
const withdraw = (source: string) => stack.http.writeOk(Handlers.withdraw, { source }, player);

async function staff<Value>(call: StaffCall, as = player): Promise<Value> {
  const data = await stack.http.writeOk<{ readonly value: Value }>(Handlers.staff, { call }, as);
  return data.value;
}
const giveTo = (userId: string, source: string, coins = 5) =>
  staff<string>({ kind: "give", userId, source, coins });
const buy = (userId: string, receipt = "r-1") =>
  staff<string>({ kind: "purchase", userId, receipt, coins: 100 });
const refund = (receipt = "r-1") => staff<unknown>({ kind: "refund", receipt });
const reverse = (receipt = "r-1") => staff<unknown>({ kind: "reverse", receipt });
type Coins = { readonly coins: number };
const listOf = (request: { userId?: string; sourcePrefix?: string } = {}) =>
  staff<GrantPage<Coins>>({ kind: "list", ...request });
const bySource = (grants: readonly GrantRecord<Coins>[]) =>
  Object.fromEntries(
    grants.map(({ source, content, status }) => [source, [content.coins, status]]),
  );

// the source as `list` and `claim` hand it out
const listed = (receipt = "r-1") => purchaseSource(receipt);
const handedOut = (source: string) => ({ source, readableSource: source, content: { coins: 5 } });

const hookCtx = (userId: string): UserDataHookCtx => ({
  db: createTenantDb({ db: stack.db, tenantId, mode: "tenant" }),
  registry: stack.registry,
  tenantId,
  userId,
});

describe("game grants", () => {
  test("the same source counts once per player", async () => {
    expect(await reward("video:1")).toEqual({ outcome: "given", isGiven: true });
    expect(await reward("video:1")).toEqual({ outcome: "already-given", isGiven: true });
    expect(await reward("video:1", other)).toEqual({ outcome: "given", isGiven: true });
    expect(await claim()).toEqual({ claimed: [handedOut("video:1")] });
  });

  test("the same source arriving twice at once counts once", async () => {
    const results = await Promise.all([reward("video:1"), reward("video:1")]);
    expect(results).toContainEqual({ outcome: "given", isGiven: true });
    expect(results).toContainEqual({ outcome: "already-given", isGiven: true });
  });

  test("claim hands out each grant exactly once", async () => {
    await reward("video:1");
    await reward("video:2");
    const first = await claim();
    expect(first).toEqual({
      claimed: expect.arrayContaining([handedOut("video:1"), handedOut("video:2")]),
    });
    expect(await claim()).toEqual({ claimed: [] });
    expect(await reward("video:1")).toEqual({ outcome: "already-given", isGiven: true });
    expect(await claim()).toEqual({ claimed: [] });
  });

  test("waiting shows the grants without claiming them", async () => {
    await reward("video:1");
    await reward("video:2", other);
    const own = [handedOut("video:1")];
    const peek = () => stack.http.writeOk(Handlers.peek, {}, player);
    expect(await peek()).toEqual({ waiting: own });
    expect(await claim()).toEqual({ claimed: own });
    expect(await peek()).toEqual({ waiting: [] });
  });

  test("a failing handler leaves no grant behind", async () => {
    await stack.http.writeErr(Handlers.reward, { source: "video:1", isFailing: true }, player);
    expect(await claim()).toEqual({ claimed: [] });
  });

  test("withdrawing before the claim removes it for good", async () => {
    await reward("gift:1");
    const content = { coins: 5 };
    expect(await withdraw("gift:1")).toEqual({
      outcome: "withdrawn",
      wasClaimed: false,
      content,
    });
    expect(await claim()).toEqual({ claimed: [] });
    expect(await reward("gift:1")).toEqual({ outcome: "already-given", isGiven: true });
  });

  test("withdrawing after the claim says so, once", async () => {
    await reward("gift:1");
    await claim();
    const taken = { wasClaimed: true, content: { coins: 5 } };
    expect(await withdraw("gift:1")).toEqual({ outcome: "withdrawn", ...taken });
    expect(await withdraw("gift:1")).toEqual({ outcome: "already-withdrawn", ...taken });
    expect(await withdraw("gift:2")).toEqual({ outcome: "not-given" });
  });

  test("grants of the system tenant stay out of other tenants", async () => {
    const inSystemTenant = { ...player, tenantId: SYSTEM_TENANT_ID };
    await reward("gift:1", inSystemTenant);
    expect(await stack.http.writeOk(Handlers.peek, {}, player)).toEqual({ waiting: [] });
    expect(await claim()).toEqual({ claimed: [] });
    expect(await withdraw("gift:1")).toEqual({ outcome: "not-given" });
    expect(await reward("gift:1")).toEqual({ outcome: "given", isGiven: true });
    expect((await claim(inSystemTenant))["claimed"]).toHaveLength(1);
  });

  test("the export names a purchase without its receipt", async () => {
    await buy(player.id, "android:secret-token");
    const receipts = await gameReceiptExportHook(hookCtx(player.id));
    const granted = await gameGrantExportHook(hookCtx(player.id));
    expect(receipts?.rows).toMatchObject([
      {
        purchaseId: purchaseIdOf("android:secret-token"),
        state: "redeemed",
        givenAt: expect.any(Number),
      },
    ]);
    expect(JSON.stringify([receipts, granted])).not.toContain("secret-token");
  });

  test("takes over the former purchase source without giving the receipt twice", async () => {
    const former = () =>
      staff<string>({ kind: "import", userId: player.id, source: "purchase:android:secret-token" });
    expect(await former()).toBe("imported");
    expect(await former()).toBe("already-there");
    expect(await buy(player.id, "android:secret-token")).toBe("already-given");
    const own = await listOf({ userId: player.id });
    expect(own.grants.map(({ source }) => source)).toEqual([listed("android:secret-token")]);
    expect(JSON.stringify(own)).not.toContain("secret-token");
  });

  test("lists and exports a purchase under its order number", async () => {
    await staff({ kind: "detailed", userId: player.id, receipt: "ios:secret-token" });
    await reward("video:1");
    const own = await listOf({ userId: player.id });
    expect(own.grants.map((grant) => grant.readableSource).sort()).toEqual([
      "purchase:ios:tx-1",
      "video:1",
    ]);
    const bought = await staff<PurchasePage>({ kind: "purchases", userId: player.id });
    expect(bought.purchases[0]?.readableSource).toBe("purchase:ios:tx-1");
    const granted = await gameGrantExportHook(hookCtx(player.id));
    expect(granted?.rows.map((row) => row["source"]).sort()).toEqual([
      "purchase:ios:tx-1",
      "video:1",
    ]);
    const order = expect.objectContaining({ readableSource: "purchase:ios:tx-1" });
    const peeked = await stack.http.writeOk(Handlers.peek, {}, player);
    expect(peeked).toMatchObject({ waiting: expect.arrayContaining([order]) });
    const claimed = await claim();
    expect(claimed).toMatchObject({ claimed: expect.arrayContaining([order]) });
    expect(JSON.stringify([own, bought, granted, peeked, claimed])).not.toContain("secret-token");
  });

  test("export and erasure cover only the player's own grants", async () => {
    await reward("video:1");
    await reward("video:1", other);
    const exported = await gameGrantExportHook(hookCtx(player.id));
    expect(exported?.rows).toHaveLength(1);
    expect(exported?.rows[0]).toMatchObject({ userId: player.id, source: "video:1" });

    await gameGrantDeleteHook(hookCtx(player.id), "delete");
    expect(await gameGrantExportHook(hookCtx(player.id))).toBeNull();
    expect((await gameGrantExportHook(hookCtx(other.id)))?.rows).toHaveLength(1);
  });

  test("lists the grants of one player or all, by source prefix, page by page", async () => {
    await reward("save:1");
    await claim();
    await reward("save:2");
    await reward("video:1");
    await reward("save:1", other);

    const own = await listOf({ userId: player.id, sourcePrefix: "save:" });
    expect(own.nextCursor).toBeNull();
    expect(bySource(own.grants)).toEqual({ "save:1": [5, "claimed"], "save:2": [5, "waiting"] });
    expect(own.grants.find(({ source }) => source === "save:1")?.claimedAt).toBeNumber();
    expect(own.grants.find(({ source }) => source === "save:2")?.claimedAt).toBeNull();

    const seen: string[] = [];
    let cursor: string | undefined;
    do {
      const page: GrantPage<Coins> = await staff({ kind: "list", limit: 3, cursor });
      seen.push(...page.grants.map(({ userId, source }) => `${userId} ${source}`));
      cursor = page.nextCursor ?? undefined;
    } while (cursor !== undefined);
    expect(seen).toHaveLength(4);
    expect(new Set(seen).size).toBe(4);
  });

  test("a prefix is taken literally", async () => {
    await reward("a_b:1");
    await reward("axb:1");
    expect((await listOf({ sourcePrefix: "a_" })).grants.map(({ source }) => source)).toEqual([
      "a_b:1",
    ]);
  });

  test("swaps two players' grants of a prefix, shared sources included", async () => {
    await giveTo(player.id, "save:shared", 1);
    await giveTo(player.id, "save:mine", 2);
    await claim();
    await giveTo(other.id, "save:shared", 3);
    await giveTo(other.id, "save:theirs", 4);
    await giveTo(player.id, "video:1", 9);

    const swap = { kind: "swap", first: player.id, second: other.id, prefix: "save:" } as const;
    expect(await staff<{ moved: number }>(swap)).toEqual({ moved: 4 });
    expect(bySource((await listOf({ userId: player.id })).grants)).toEqual({
      "save:shared": [3, "waiting"],
      "save:theirs": [4, "waiting"],
      "video:1": [9, "waiting"],
    });
    expect(bySource((await listOf({ userId: other.id })).grants)).toEqual({
      "save:shared": [1, "claimed"],
      "save:mine": [2, "claimed"],
    });
    await stack.http.writeErr(Handlers.staff, { call: { ...swap, prefix: "" } }, player);
  });

  test("forget erases one player's grants", async () => {
    await reward("video:1");
    await reward("video:1", other);
    await stack.http.writeOk(Handlers.erase, { userId: player.id }, player);
    expect((await listOf()).grants.map(({ userId }) => userId)).toEqual([other.id]);
    expect(await reward("video:1")).toEqual({ outcome: "given", isGiven: true });
  });

  test("takes long sources up to the limit", async () => {
    const longest = "字".repeat(MAX_GRANT_SOURCE_LENGTH);
    expect(await giveTo(player.id, longest)).toBe("given");
    expect(await giveTo(player.id, longest)).toBe("already-given");
    const call = { kind: "give", userId: player.id, source: `${longest}x`, coins: 1 };
    await stack.http.writeErr(Handlers.staff, { call }, player);
  });

  test("a receipt pays out to one player only", async () => {
    expect(await buy(player.id)).toBe("given");
    expect(await buy(player.id)).toBe("already-given");
    expect(await buy(other.id)).toBe("taken");
    expect((await listOf({ userId: other.id })).grants).toEqual([]);
  });

  test("two players redeeming one receipt at once get it once", async () => {
    const results = await Promise.all([player.id, other.id].map((userId) => buy(userId)));
    expect(results.sort()).toEqual(["given", "taken"]);
  });

  test("a refund reported before the purchase keeps it from paying out", async () => {
    expect(await refund()).toEqual({ outcome: "remembered" });
    expect(await refund()).toEqual({ outcome: "already-refunded" });
    expect(await buy(player.id)).toBe("refunded");
    expect((await listOf()).grants).toEqual([]);
    expect(await reverse()).toEqual({ outcome: "reopened" });
    expect(await reverse()).toEqual({ outcome: "not-refunded" });
    expect(await buy(player.id)).toBe("given");
  });

  test("a refund takes the purchase back and its reversal restores it", async () => {
    const affected = { userId: player.id, content: { coins: 100 } };
    await buy(player.id);
    expect(await refund()).toEqual({ outcome: "withdrawn", wasClaimed: false, ...affected });
    expect(await buy(player.id)).toBe("refunded");
    expect(await reverse()).toEqual({ outcome: "restored", wasClaimed: false, ...affected });
    expect(bySource((await listOf()).grants)).toEqual({ [listed()]: [100, "waiting"] });

    await claim();
    expect(await refund()).toEqual({ outcome: "withdrawn", wasClaimed: true, ...affected });
    expect(await reverse()).toEqual({ outcome: "restored", wasClaimed: true, ...affected });
    expect(bySource((await listOf()).grants)).toEqual({ [listed()]: [100, "claimed"] });
  });

  test("a purchase cannot go through give or withdraw", async () => {
    const source = purchaseSource("r-1");
    const call = { kind: "give", userId: player.id, source, coins: 1 };
    await stack.http.writeErr(Handlers.staff, { call }, player);
    await buy(player.id);
    await stack.http.writeErr(Handlers.withdraw, { source }, player);
  });

  test("a swap moves the receipt along with the purchase", async () => {
    await buy(player.id);
    const swap = { kind: "swap", first: player.id, second: other.id, prefix: "purchase:" };
    await staff(swap as StaffCall);
    expect(await buy(other.id)).toBe("already-given");
    expect(await buy(player.id)).toBe("taken");
  });

  test("a swap between two holders of one purchase moves its receipt too", async () => {
    await buy(player.id);
    await on("join", other.id);
    await staff({ kind: "swap", first: player.id, second: other.id, prefix: "purchase:" });
    expect(await recordsOf()).toMatchObject([{ userId: other.id }]);
    expect(await buy(player.id)).toBe("taken");
  });

  test("a purchase says whether it was a test and whether it was paid", async () => {
    const unowned = { kind: "import-unowned", receipt: "r-test", isTest: true } as const;
    await staff(unowned);
    expect(await recordsOf()).toMatchObject([
      { environment: "sandbox", purchaseKind: "test", isPaid: false },
    ]);
  });

  test("purchases come newest first, filtered and in pages", async () => {
    const make = (receipt: string, givenAt: number, productId = "coins_100", isTest = false) =>
      staff({ kind: "import-unowned", receipt, givenAt, productId, isTest });
    await make("r-old", 1000);
    await make("r-mid", 2000, "no_ads", true);
    await make("r-new", 3000);
    const ids = async (request: Omit<Extract<StaffCall, { kind: "purchases" }>, "kind"> = {}) =>
      (await staff<PurchasePage>({ kind: "purchases", ...request })).purchases.map(
        ({ purchaseId }) => purchaseId,
      );
    const old = purchaseIdOf("r-old");
    const mid = purchaseIdOf("r-mid");
    const recent = purchaseIdOf("r-new");

    expect(await ids()).toEqual([recent, mid, old]);
    expect(await ids({ oldestFirst: true })).toEqual([old, mid, recent]);
    expect(await ids({ productId: "no_ads" })).toEqual([mid]);
    expect(await ids({ environment: "production" })).toEqual([recent, old]);
    expect(await ids({ state: "open" })).toEqual([]);
    expect(await ids({ state: "redeemed" })).toEqual([recent, mid, old]);
    expect(await ids({ userId: player.id })).toEqual([]);
    expect(await ids({ from: 2000, to: 3000 })).toEqual([mid]);

    for (const oldestFirst of [false, true]) {
      const paged: string[] = [];
      let cursor: string | undefined;
      do {
        const page: PurchasePage = await staff<PurchasePage>({
          kind: "purchases",
          limit: 1,
          from: 1000,
          to: 4000,
          oldestFirst,
          ...(cursor !== undefined && { cursor }),
        });
        paged.push(...page.purchases.map(({ purchaseId }) => purchaseId));
        cursor = page.nextCursor ?? undefined;
      } while (cursor !== undefined && paged.length < 5);
      expect(paged).toEqual(oldestFirst ? [old, mid, recent] : [recent, mid, old]);
    }
  });

  test("listed grants have an id and do not show the receipt of a purchase", async () => {
    await buy(player.id, "android:secret-token");
    const [grant] = (await listOf()).grants;
    expect(grant?.id).toBeString();
    expect(grant?.source).toBe(purchaseSource("android:secret-token"));
    expect(JSON.stringify(await claim())).not.toContain("secret-token");
  });

  test("an import without an account notes an open purchase and gives nothing", async () => {
    const unowned = { kind: "import-unowned", receipt: "r-1" } as const;
    expect(await staff<string>(unowned)).toBe("imported");
    expect(await staff<string>(unowned)).toBe("already-there");
    expect((await listOf()).grants).toEqual([]);
    expect(await recordsOf()).toMatchObject([{ state: "open", userId: null, givenAt: null }]);
    expect(
      await staff<string>({ kind: "assign", userId: player.id, purchaseId: purchaseIdOf("r-1") }),
    ).toBe("given");
    expect((await listOf()).grants).toMatchObject([{ userId: player.id, content: { coins: 9 } }]);
    expect(await buy(other.id)).toBe("taken");
  });

  test("a paid-out import without an account stays spent", async () => {
    await staff({ kind: "import-unowned", receipt: "r-1", givenAt: 1000 });
    expect(await buy(player.id)).toBe("taken");
    expect((await listOf()).grants).toEqual([]);
  });

  test("an imported grant keeps its state and is not given again", async () => {
    const claimedAt = Date.UTC(2025, 0, 2, 3, 4, 5);
    const imported = { kind: "import", userId: player.id, source: "video:old", claimedAt } as const;
    expect(await staff<string>(imported)).toBe("imported");
    expect(await staff<string>(imported)).toBe("already-there");
    expect(await reward("video:old")).toMatchObject({ outcome: "already-given" });
    expect((await listOf()).grants).toMatchObject([{ status: "claimed", claimedAt }]);
    expect(await claim()).toEqual({ claimed: [] });
  });

  test("an imported purchase spends its receipt", async () => {
    const source = purchaseSource("r-1");
    const imported = { kind: "import", userId: player.id, source } as const;
    expect(await staff<string>(imported)).toBe("imported");
    expect(await staff<string>(imported)).toBe("already-there");
    expect(await staff<string>({ ...imported, userId: other.id })).toBe("taken");
    expect(await buy(player.id)).toBe("already-given");
    expect(await buy(other.id)).toBe("taken");
    expect((await listOf()).grants).toMatchObject([{ source: listed(), status: "waiting" }]);
    expect(await refund()).toMatchObject({ outcome: "withdrawn" });
  });

  test("an import does not give a receipt that was refunded before", async () => {
    await refund();
    const source = purchaseSource("r-1");
    expect(await staff<string>({ kind: "import", userId: player.id, source })).toBe("refunded");
    expect((await listOf()).grants).toEqual([]);
  });

  const on = <T>(kind: string, userId: string, receipt = "r-1") =>
    staff<T>({ kind, userId, receipt } as StaffCall);
  const recordsOf = async () => (await staff<PurchasePage>({ kind: "purchases" })).purchases;

  test("a purchase keeps product, price and its history", async () => {
    await on("detailed", player.id);
    expect(await recordsOf()).toMatchObject([
      { purchaseId: purchaseIdOf("r-1"), userId: player.id, state: "redeemed", ...details },
    ]);
    await refund();
    expect(await recordsOf()).toMatchObject([{ state: "refunded" }]);
    await reverse();
    const [record] = await recordsOf();
    expect(record?.state).toBe("refund-reversed");
    expect([record?.givenAt, record?.refundedAt, record?.reversedAt]).not.toContain(null);
  });

  test("a store refund reported before the purchase leaves it refunded", async () => {
    await stack.dispatcher.write(
      "game-grants:write:settle-note",
      { receipt: "r-1", change: "refunded" },
      createSystemUser(tenantId),
    );
    expect(await recordsOf()).toMatchObject([{ state: "refunded", userId: null }]);
    expect(await on<string>("note", player.id)).toBe("already-there");
    expect(await buy(player.id)).toBe("refunded");
  });

  test("a reported purchase nobody owns stays open until someone redeems it", async () => {
    expect(await on<string>("note", player.id)).toBe("noted");
    expect(await on<string>("note", player.id)).toBe("already-there");
    expect(await recordsOf()).toMatchObject([{ state: "open", userId: null, givenAt: null }]);
    expect(await buy(player.id)).toBe("given");
    expect(await recordsOf()).toMatchObject([{ state: "redeemed", platform: "android" }]);
  });

  test("joining gives a second account the goods, up to the limit, and a refund takes all", async () => {
    await buy(player.id);
    expect(await on<string>("join", other.id)).toBe("given");
    expect(await on<string>("join", other.id)).toBe("already-given");
    expect(await on<string>("join", "third-player")).toBe("taken");
    expect(await buy(other.id)).toBe("taken");

    expect(await refund()).toMatchObject({
      outcome: "withdrawn",
      userId: player.id,
      others: [{ userId: other.id }],
    });
    expect((await listOf()).grants.map((grant) => grant.status)).toEqual([
      "withdrawn",
      "withdrawn",
    ]);
    expect(await on<string>("join", "third-player")).toBe("refunded");
  });

  test("joining refuses a limit that would not limit", async () => {
    await buy(player.id);
    const error = await stack.http.writeErr(
      "test-game:write:staff",
      { call: { kind: "join-without-limit", userId: other.id, receipt: "r-1" } },
      player,
    );
    expect(error.details).toMatchObject({ reason: "invalid_max_accounts" });
  });

  test("moving takes the purchase from one account to the other", async () => {
    await buy(player.id);
    await claim();

    const moved = await on("move", other.id);
    expect(moved).not.toHaveProperty("replaced");
    expect(moved).toEqual({
      outcome: "moved",
      previous: { userId: player.id, wasClaimed: true, content: { coins: 100 } },
    });
    expect((await listOf()).grants).toMatchObject([
      { userId: other.id, status: "waiting", content: { coins: 2 } },
    ]);
    expect(await recordsOf()).toMatchObject([{ userId: other.id }]);
    expect(await buy(player.id)).toBe("taken");
  });

  test.each([
    { shared: "collected", isCollected: true },
    { shared: "still waiting", isCollected: false },
  ])(
    "moving to an account that joined gives it the whole purchase once, shared part $shared",
    async ({ isCollected }) => {
      await on("detailed-alias", player.id, "ios:a");
      await on("join", other.id, "ios:a");
      if (isCollected) await claim(other);

      expect(await on("move", other.id, "ios:a")).toEqual({
        outcome: "moved",
        previous: { userId: player.id, wasClaimed: false, content: { coins: 100 } },
        replaced: { userId: other.id, wasClaimed: isCollected, content: { coins: 1 } },
      });
      expect((await listOf()).grants).toMatchObject([
        {
          userId: other.id,
          status: "waiting",
          content: { coins: 2 },
          readableSource: "purchase:ios:tx-1",
        },
        {
          userId: other.id,
          status: "withdrawn",
          content: { coins: 1 },
          readableSource: expect.stringMatching(/^replaced-join:.+:purchase:ios:tx-1$/),
        },
      ]);
      expect(await claim(other)).toMatchObject({ claimed: [{ content: { coins: 2 } }] });
      expect(await claim(other)).toEqual({ claimed: [] });
      expect(await on("move", other.id, "ios:a")).toEqual({ outcome: "already-given" });
      expect(await refund("ios:a")).toEqual({
        outcome: "withdrawn",
        userId: other.id,
        wasClaimed: true,
        content: { coins: 2 },
      });
    },
  );

  test("a taken-over purchase known only by its order id is found by it", async () => {
    const imported = { kind: "import-old", userId: player.id } as const;
    expect(await staff<string>(imported)).toBe("imported");
    expect(await staff<string>(imported)).toBe("already-there");
    expect(await claim()).toEqual({ claimed: [] });

    expect(await on("refund-by-id", player.id, "android:a-token")).toMatchObject({
      outcome: "withdrawn",
      userId: player.id,
    });
    expect(await recordsOf()).toMatchObject([
      { purchaseId: purchaseIdOf("android:GPA.order-old"), state: "refunded" },
    ]);
  });

  test("importing a purchase noted under another key credits that receipt", async () => {
    await on("note-old", player.id, "android:a-token");
    const imported = { kind: "import-old", userId: player.id } as const;
    expect(await staff<string>(imported)).toBe("imported");
    expect(await staff<string>(imported)).toBe("already-there");
    expect((await listOf()).grants).toMatchObject([
      { source: listed("android:a-token"), status: "claimed" },
    ]);

    expect(await refund("android:a-token")).toMatchObject({
      outcome: "withdrawn",
      userId: player.id,
    });
    expect((await listOf()).grants).toMatchObject([{ status: "withdrawn" }]);
  });

  async function isReceiptLockAwaited(): Promise<boolean> {
    const rows = await executeRawQuery(
      stack.db,
      "SELECT 1 FROM pg_locks WHERE locktype = 'advisory' AND NOT granted AND classid::bigint = ANY($1)",
      [[0x67_67_72_63, 0x67_67_72_69]],
    );
    return rows.length > 0;
  }

  // Starts `second` while `first` has run but not committed, then lets both finish.
  async function overlap(first: StaffCall, second: StaffCall): Promise<unknown> {
    const reached = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    heldCall = { kind: first.kind, reached: reached.resolve, released: release.promise };
    const firstDone = staff(first);
    await reached.promise;
    let isSecondDone = false;
    const secondDone = staff(second).finally(() => {
      isSecondDone = true;
    });
    // either it queues behind the first, or it ran past it
    await waitFor(async () => isSecondDone || (await isReceiptLockAwaited()));
    release.resolve();
    await firstDone;
    return secondDone;
  }

  for (const order of ["join first", "refund first"] as const) {
    test(`a join under another key and a refund leave no grant behind (${order})`, async () => {
      await on("detailed", player.id, "ios:a");
      const join = { kind: "join-alias", userId: other.id, receipt: "ios:b" } as const;
      const refunding = { kind: "refund", receipt: "ios:a" } as const;
      if (order === "join first") await overlap(join, refunding);
      else expect(await overlap(refunding, join)).toBe("refunded");

      const { grants: all } = await listOf();
      expect(all.filter(({ status }) => status !== "withdrawn")).toEqual([]);
    });
  }

  test("one transaction id under two keys at once pays out once", async () => {
    const first = { kind: "detailed", userId: player.id, receipt: "ios:a" } as const;
    const second = { kind: "detailed-alias", userId: other.id, receipt: "ios:b" } as const;
    expect(await overlap(first, second)).toBe("taken");
    expect((await listOf()).grants).toHaveLength(1);
  });

  test("a purchase that was refunded before the take-over stays refunded", async () => {
    const refundedAt = Date.UTC(2025, 1, 1);
    await staff({ kind: "import-old", userId: player.id, refundedAt });
    expect(await recordsOf()).toMatchObject([{ state: "refunded", refundedAt }]);
    expect((await listOf()).grants).toMatchObject([{ status: "withdrawn" }]);
  });

  for (const strategy of ["delete", "anonymize"] as const) {
    test(`a receipt stays spent after account erasure (${strategy})`, async () => {
      await buy(player.id);
      expect((await gameReceiptExportHook(hookCtx(player.id)))?.rows).toHaveLength(1);
      await gameGrantDeleteHook(hookCtx(player.id), strategy);
      await gameReceiptDeleteHook(hookCtx(player.id), strategy);
      expect(await gameReceiptExportHook(hookCtx(player.id))).toBeNull();
      expect(await buy(other.id)).toBe("taken");
      expect(await refund()).toEqual({ outcome: "remembered" });
    });
  }

  test("forget keeps the receipts of the player spent", async () => {
    await buy(player.id);
    await stack.http.writeOk(Handlers.erase, { userId: player.id }, player);
    expect((await gameReceiptExportHook(hookCtx(player.id))) ?? null).toBeNull();
    expect(await buy(other.id)).toBe("taken");
  });
});

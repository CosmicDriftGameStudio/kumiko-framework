import * as z from "zod";
import {
  type ImportOutcome,
  type IsPlayer,
  instantOf,
  type Limit,
  lockPlayers,
  pairOf,
  type SocialContext,
  type SocialReadContext,
} from "./context.ts";
import { gameBlockTable, gameFriendshipTable } from "./table.ts";

export type BlockOutcome =
  "blocked" | "already-blocked" | "self" | "unavailable" | "too-many-blocks";

type BlockReadContext = Pick<SocialReadContext, "db">;

const blockSchema = z.object({ userId: z.string(), blockedUserId: z.string() });

const blockWhere = (ctx: BlockReadContext, userId: string, blockedUserId: string) => ({
  tenantId: ctx.db.tenantId,
  userId,
  blockedUserId,
});

export const hasBlocked = async (ctx: BlockReadContext, userId: string, blockedUserId: string) =>
  (await ctx.db.fetchOne(gameBlockTable, blockWhere(ctx, userId, blockedUserId))) !== undefined;

/** True if either of the two blocked the other. */
export async function isBlockedBetween(
  ctx: BlockReadContext,
  userId: string,
  otherId: string,
): Promise<boolean> {
  return (await hasBlocked(ctx, userId, otherId)) || (await hasBlocked(ctx, otherId, userId));
}

export const liftBlock = (ctx: BlockReadContext, userId: string, blockedUserId: string) =>
  ctx.db.deleteMany(gameBlockTable, blockWhere(ctx, userId, blockedUserId));

/** Those of `others` with a block between them and `userId`, in either direction. */
export async function blockedAmong(
  ctx: BlockReadContext,
  userId: string,
  others: readonly string[],
): Promise<ReadonlySet<string>> {
  if (others.length === 0) return new Set();
  const { tenantId } = ctx.db;
  const own = await ctx.db.selectMany(gameBlockTable, {
    tenantId,
    userId,
    blockedUserId: others,
  });
  const theirs = await ctx.db.selectMany(gameBlockTable, {
    tenantId,
    userId: others,
    blockedUserId: userId,
  });
  return new Set([
    ...own.map((row) => blockSchema.parse(row).blockedUserId),
    ...theirs.map((row) => blockSchema.parse(row).userId),
  ]);
}

/** Everybody `userId` blocked. */
export async function blockedBy(
  ctx: BlockReadContext,
  userId: string,
): Promise<ReadonlySet<string>> {
  const rows = await ctx.db.selectMany(gameBlockTable, { tenantId: ctx.db.tenantId, userId });
  return new Set(rows.map((row) => blockSchema.parse(row).blockedUserId));
}

/** Everybody who blocked `userId`. For filtering on the server; never show it to that player. */
export async function blockersOf(
  ctx: BlockReadContext,
  userId: string,
): Promise<ReadonlySet<string>> {
  const rows = await ctx.db.selectMany(gameBlockTable, {
    tenantId: ctx.db.tenantId,
    blockedUserId: userId,
  });
  return new Set(rows.map((row) => blockSchema.parse(row).userId));
}

export type ImportBlockRequest = {
  readonly userId: string;
  readonly blockedUserId: string;
  /** Epoch milliseconds. */
  readonly since: number;
};

export function createBlocks(config: {
  readonly isPlayer: IsPlayer;
  readonly maxBlocks: Limit;
  readonly keepFriendshipOnBlock: boolean;
}) {
  const { isPlayer, maxBlocks, keepFriendshipOnBlock } = config;

  async function isFull(ctx: SocialContext, userId: string): Promise<boolean> {
    if (maxBlocks === "unlimited") return false;
    const held = await ctx.db.count(gameBlockTable, { tenantId: ctx.db.tenantId, userId });
    return held >= maxBlocks;
  }

  /** Also ends open requests between the two, and the friendship unless it is only hidden. */
  async function block(ctx: SocialContext, other: string): Promise<BlockOutcome> {
    const me = String(ctx.user.id);
    if (other === me) return "self";
    await lockPlayers(ctx, me, other);
    if (!(await isPlayer(ctx, other))) return "unavailable";
    if (await hasBlocked(ctx, me, other)) return "already-blocked";
    if (await isFull(ctx, me)) return "too-many-blocks";
    await ctx.db.insertOne(gameBlockTable, { ...blockWhere(ctx, me, other), since: ctx.tz.now() });
    await ctx.db.deleteMany(gameFriendshipTable, {
      ...pairOf(ctx, me, other),
      ...(keepFriendshipOnBlock && { accepted: false }),
    });
    return "blocked";
  }

  async function unblock(ctx: SocialContext, other: string): Promise<"unblocked" | "not-blocked"> {
    const me = String(ctx.user.id);
    await lockPlayers(ctx, me, other);
    const removed = await liftBlock(ctx, me, other);
    return removed > 0 ? "unblocked" : "not-blocked";
  }

  /** For server-side migration only: takes over a block with its time, past every limit. */
  async function importBlock(
    ctx: SocialReadContext,
    { userId, blockedUserId, since }: ImportBlockRequest,
  ): Promise<ImportOutcome> {
    if (userId === blockedUserId) return "self";
    await lockPlayers(ctx, userId, blockedUserId);
    if (await hasBlocked(ctx, userId, blockedUserId)) return "already-there";
    await ctx.db.insertOne(gameBlockTable, {
      ...blockWhere(ctx, userId, blockedUserId),
      since: instantOf(since),
    });
    return "imported";
  }

  return { block, unblock, hasBlocked, isBlockedBetween, blockedBy, blockersOf, importBlock };
}

import { generateId } from "@cosmicdrift/kumiko-framework/utils";
import * as z from "zod";
import { decodeCursor, encodeCursor, type PageRequest, pageSizeOf } from "../paging.ts";
import { blockedAmong, hasBlocked, isBlockedBetween, liftBlock } from "./blocks.ts";
import {
  type ImportOutcome,
  type IsPlayer,
  idFromFormer,
  instantOf,
  instantSchema,
  isUuid,
  type Limit,
  lockPlayers,
  pairOf,
  type SocialContext,
  type SocialReadContext,
} from "./context.ts";
import { gameFriendshipTable } from "./table.ts";

export type AskFriendOutcome =
  | "requested"
  | "befriended"
  | "already-requested"
  | "already-friends"
  | "self"
  /** No such player, or one who blocked the caller; the two are not told apart. */
  | "unavailable"
  | "you-blocked-them"
  | "too-many-friends"
  | "too-many-requests";

export type AskFriendOptions = {
  /** Lifts the caller's own block if the request goes through; never the other player's. */
  readonly liftOwnBlock?: boolean;
};

export type ImportFriendshipRequest = {
  readonly userId: string;
  readonly otherId: string;
  /** Epoch milliseconds: since when they are friends. */
  readonly since: number;
};

export type ImportFriendRequestRequest = {
  /** The request's id in the game's own store; `acceptFriend` and `declineFriend` take it too. */
  readonly formerId?: string;
  readonly fromUserId: string;
  readonly toUserId: string;
  /** Epoch milliseconds. */
  readonly askedAt: number;
};

export type ImportFriendRequestOutcome =
  | "imported"
  | "already-there"
  /** The other one had asked too, so the two are friends now. */
  | "befriended"
  | "self"
  /** One of the two blocked the other; nothing was written. */
  | "blocked";

/** An open request, by its id or by the other player: two players have at most one. */
export type RequestRef =
  | { readonly requestId: string; readonly userId?: never }
  | { readonly userId: string; readonly requestId?: never };

const isStanding = (outcome: AskFriendOutcome) =>
  outcome === "requested" ||
  outcome === "befriended" ||
  outcome === "already-requested" ||
  outcome === "already-friends";

export type AcceptFriendOutcome = "befriended" | "not-found" | "too-many-friends";

export type Friend = {
  readonly userId: string;
  /** Epoch milliseconds: since when they are friends, or when the request was made. */
  readonly since: number;
};

export type FriendRequest = Friend & {
  /** Stays the same as long as the request is open. */
  readonly requestId: string;
};

export type FriendPage<Entry extends Friend = Friend> = {
  readonly players: readonly Entry[];
  /** Pass it back to get the next page; null after the last one. */
  readonly nextCursor: string | null;
};

const friendshipSchema = z.object({
  userA: z.string(),
  userB: z.string(),
  requestedBy: z.string(),
  accepted: z.boolean(),
  since: instantSchema,
  requestId: z.string(),
});

export const toFriendship = (row: unknown) => friendshipSchema.parse(row);

export const otherOf = ({ userA, userB }: { userA: string; userB: string }, userId: string) =>
  userA === userId ? userB : userA;

// Where clauses have no OR: a player's rows are read once per column he can be in.
const SIDES = ["userA", "userB"] as const;
type Side = (typeof SIDES)[number];

const cursorSchema = z.object({ side: z.enum(SIDES), after: z.string() });
type Cursor = z.infer<typeof cursorSchema>;

const otherSide = (side: Side): Side => (side === "userA" ? "userB" : "userA");

export function createFriends(config: {
  readonly isPlayer: IsPlayer;
  readonly maxFriends: Limit;
  readonly maxOpenRequests: Limit;
}) {
  const { isPlayer, maxFriends, maxOpenRequests } = config;

  const countFriendships = (
    ctx: SocialReadContext,
    userId: string,
    where: Record<string, unknown>,
  ) =>
    Promise.all(
      SIDES.map((side) =>
        ctx.db.count(gameFriendshipTable, {
          ...where,
          tenantId: ctx.db.tenantId,
          [side]: userId,
        }),
      ),
    ).then(([first = 0, second = 0]) => first + second);

  async function hasRoomForFriend(ctx: SocialContext, other: string): Promise<boolean> {
    if (maxFriends === "unlimited") return true;
    for (const userId of [String(ctx.user.id), other]) {
      if ((await countFriendships(ctx, userId, { accepted: true })) >= maxFriends) return false;
    }
    return true;
  }

  async function findPair(ctx: SocialContext, other: string) {
    const row = await ctx.db.fetchOne(gameFriendshipTable, pairOf(ctx, String(ctx.user.id), other));
    return row ? toFriendship(row) : undefined;
  }

  const areFriends = async (ctx: SocialReadContext, userId: string, otherId: string) =>
    (await ctx.db.count(gameFriendshipTable, {
      ...pairOf(ctx, userId, otherId),
      accepted: true,
    })) > 0 && !(await isBlockedBetween(ctx, userId, otherId));

  async function befriend(ctx: SocialContext, other: string) {
    if (!(await hasRoomForFriend(ctx, other))) return "too-many-friends";
    await ctx.db.updateMany(
      gameFriendshipTable,
      { accepted: true, since: ctx.tz.now() },
      pairOf(ctx, String(ctx.user.id), other),
    );
    return "befriended";
  }

  /** Asking somebody who has asked you already makes you friends. */
  async function askFriend(
    ctx: SocialContext,
    other: string,
    { liftOwnBlock = false }: AskFriendOptions = {},
  ): Promise<AskFriendOutcome> {
    const me = String(ctx.user.id);
    if (other === me) return "self";
    await lockPlayers(ctx, me, other);
    if (!(await isPlayer(ctx, other)) || (await hasBlocked(ctx, other, me))) return "unavailable";
    const blockedThem = await hasBlocked(ctx, me, other);
    if (blockedThem && !liftOwnBlock) return "you-blocked-them";
    const outcome = await requestFriendship(ctx, me, other);
    // A refused request must not cost the caller his protection.
    if (blockedThem && isStanding(outcome)) await liftBlock(ctx, me, other);
    return outcome;
  }

  async function requestFriendship(
    ctx: SocialContext,
    me: string,
    other: string,
  ): Promise<AskFriendOutcome> {
    const held = await findPair(ctx, other);
    if (held?.accepted) return "already-friends";
    if (held) return held.requestedBy === me ? "already-requested" : befriend(ctx, other);
    if (!(await hasRoomForFriend(ctx, other))) return "too-many-friends";
    if (await hasTooManyRequests(ctx, me, other)) return "too-many-requests";
    await ctx.db.insertOne(gameFriendshipTable, {
      ...pairOf(ctx, me, other),
      requestedBy: me,
      requestId: generateId(),
      accepted: false,
      since: ctx.tz.now(),
    });
    return "requested";
  }

  // Own sent and their received ones, so that nobody can use up another player's allowance to ask.
  async function hasTooManyRequests(ctx: SocialContext, me: string, other: string) {
    if (maxOpenRequests === "unlimited") return false;
    const sent = await countFriendships(ctx, me, { accepted: false, requestedBy: me });
    const received = await countFriendships(ctx, other, {
      accepted: false,
      requestedBy: { ne: other },
    });
    return sent >= maxOpenRequests || received >= maxOpenRequests;
  }

  async function findById(ctx: SocialReadContext, requestId: string) {
    for (const id of [requestId, idFromFormer(ctx, "friend-request", requestId)]) {
      if (!isUuid(id)) continue;
      const row = await ctx.db.fetchOne(gameFriendshipTable, {
        tenantId: ctx.db.tenantId,
        requestId: id,
      });
      if (row) return toFriendship(row);
    }
    return undefined;
  }

  /** The other player of the open request the reference names, both of them locked. */
  async function lockRequest(
    ctx: SocialContext,
    ref: RequestRef,
    direction: "received" | "sent",
  ): Promise<string | undefined> {
    const me = String(ctx.user.id);
    let other = ref.userId;
    let requestId: string | undefined;
    if (ref.requestId !== undefined) {
      const found = await findById(ctx, ref.requestId);
      if (!found || (found.userA !== me && found.userB !== me)) return undefined;
      other = otherOf(found, me);
      requestId = found.requestId;
    }
    if (other === undefined || other === me) return undefined;
    await lockPlayers(ctx, me, other);
    const held = await findPair(ctx, other);
    if (!held || held.accepted) return undefined;
    if (requestId !== undefined && held.requestId !== requestId) return undefined;
    return held.requestedBy === (direction === "sent" ? me : other) ? other : undefined;
  }

  const deletePair = (ctx: SocialContext, other: string) =>
    ctx.db.deleteMany(gameFriendshipTable, pairOf(ctx, String(ctx.user.id), other));

  async function acceptFriend(
    ctx: SocialContext,
    request: RequestRef,
  ): Promise<AcceptFriendOutcome> {
    const from = await lockRequest(ctx, request, "received");
    if (from === undefined) return "not-found";
    if (await isBlockedBetween(ctx, String(ctx.user.id), from)) return "not-found";
    return befriend(ctx, from);
  }

  async function declineFriend(ctx: SocialContext, request: RequestRef) {
    const from = await lockRequest(ctx, request, "received");
    if (from === undefined) return "not-found" as const;
    await deletePair(ctx, from);
    return "declined" as const;
  }

  async function withdrawRequest(ctx: SocialContext, request: RequestRef) {
    const to = await lockRequest(ctx, request, "sent");
    if (to === undefined) return "not-found" as const;
    await deletePair(ctx, to);
    return "withdrawn" as const;
  }

  async function removeFriend(ctx: SocialContext, other: string) {
    await lockPlayers(ctx, String(ctx.user.id), other);
    // To a blocked player the hidden friendship answers like none at all.
    const isHidden = await hasBlocked(ctx, other, String(ctx.user.id));
    if (isHidden || !(await findPair(ctx, other))?.accepted) return "not-found" as const;
    await deletePair(ctx, other);
    return "removed" as const;
  }

  async function pageOf(
    ctx: SocialReadContext,
    me: string,
    where: Record<string, unknown>,
    request: PageRequest,
  ): Promise<FriendPage<FriendRequest>> {
    const size = pageSizeOf(request.limit);
    let position: Cursor | null =
      request.cursor === undefined
        ? { side: "userA", after: "" }
        : decodeCursor(cursorSchema, request.cursor);
    const players: FriendRequest[] = [];
    while (position !== null && players.length < size) {
      const { side, after }: Cursor = position;
      const column = otherSide(side);
      const wanted = size - players.length;
      // One more than asked for tells whether this side has more.
      const rows: readonly unknown[] = await ctx.db.selectMany(
        gameFriendshipTable,
        { ...where, tenantId: ctx.db.tenantId, [side]: me, [column]: { gt: after } },
        { orderBy: [{ col: column, direction: "asc" }], limit: wanted + 1 },
      );
      const found = rows.slice(0, wanted).map(toFriendship);
      const hidden = await blockedAmong(
        ctx,
        me,
        found.map((one) => otherOf(one, me)),
      );
      players.push(
        ...found
          .map((one) => ({
            userId: otherOf(one, me),
            since: one.since,
            requestId: one.requestId,
          }))
          .filter(({ userId }) => !hidden.has(userId)),
      );
      const last = found.at(-1);
      if (rows.length > wanted && last) position = { side, after: otherOf(last, me) };
      else position = side === "userA" ? { side: "userB", after: "" } : null;
    }
    return { players, nextCursor: position && encodeCursor(position) };
  }

  async function friends(
    ctx: SocialReadContext,
    userId: string,
    request: PageRequest = {},
  ): Promise<FriendPage> {
    const { players, nextCursor } = await pageOf(ctx, userId, { accepted: true }, request);
    return { players: players.map(({ requestId, ...friend }) => friend), nextCursor };
  }

  const incomingRequests = (ctx: SocialReadContext, userId: string, request: PageRequest = {}) =>
    pageOf(ctx, userId, { accepted: false, requestedBy: { ne: userId } }, request);

  const outgoingRequests = (ctx: SocialReadContext, userId: string, request: PageRequest = {}) =>
    pageOf(ctx, userId, { accepted: false, requestedBy: userId }, request);

  /** For server-side migration only: takes over a friendship with its time, past every limit. */
  async function importFriendship(
    ctx: SocialReadContext,
    { userId, otherId, since }: ImportFriendshipRequest,
  ): Promise<ImportOutcome> {
    if (userId === otherId) return "self";
    await lockPlayers(ctx, userId, otherId);
    const pair = pairOf(ctx, userId, otherId);
    const row = await ctx.db.fetchOne(gameFriendshipTable, pair);
    if (row && toFriendship(row).accepted) return "already-there";
    const friendship = { accepted: true, since: instantOf(since) };
    if (row) await ctx.db.updateMany(gameFriendshipTable, friendship, pair);
    else {
      await ctx.db.insertOne(gameFriendshipTable, {
        ...pair,
        ...friendship,
        requestedBy: userId,
        requestId: generateId(),
      });
    }
    return "imported";
  }

  /** For server-side migration only: takes over an open request with its time, past every limit. */
  async function importFriendRequest(
    ctx: SocialReadContext,
    { formerId, fromUserId, toUserId, askedAt }: ImportFriendRequestRequest,
  ): Promise<ImportFriendRequestOutcome> {
    if (fromUserId === toUserId) return "self";
    await lockPlayers(ctx, fromUserId, toUserId);
    if (await isBlockedBetween(ctx, fromUserId, toUserId)) return "blocked";
    const pair = pairOf(ctx, fromUserId, toUserId);
    const row = await ctx.db.fetchOne(gameFriendshipTable, pair);
    if (row) {
      const held = toFriendship(row);
      if (held.accepted || held.requestedBy === fromUserId) return "already-there";
      await ctx.db.updateMany(
        gameFriendshipTable,
        { accepted: true, since: instantOf(askedAt) },
        pair,
      );
      return "befriended";
    }
    await ctx.db.insertOne(gameFriendshipTable, {
      ...pair,
      requestedBy: fromUserId,
      requestId:
        formerId === undefined ? generateId() : idFromFormer(ctx, "friend-request", formerId),
      accepted: false,
      since: instantOf(askedAt),
    });
    return "imported";
  }

  return {
    importFriendRequest,
    importFriendship,
    askFriend,
    acceptFriend,
    declineFriend,
    withdrawRequest,
    removeFriend,
    areFriends,
    friends,
    incomingRequests,
    outgoingRequests,
  };
}

import { UnprocessableError } from "@cosmicdrift/kumiko-framework/errors";
import { compareByCodepoint } from "@cosmicdrift/kumiko-framework/utils";
import * as z from "zod";
import { decodeCursor, encodeCursor, type PageRequest, pageSizeOf } from "../paging.ts";
import {
  GameGrantStatuses,
  gameReceiptTable,
  type PurchaseEnvironment,
  type PurchaseKind,
  PurchaseKinds,
  type PurchasePlatform,
  type PurchaseState,
} from "./entity.ts";
import {
  createGrant,
  findGrant,
  GiveOutcomes,
  type GrantContext,
  type GrantRow,
  lockPlayer,
  lockPurchaseReceipt,
  purchaseKeyOf,
  selectGrants,
  updateGrant,
} from "./grant-store.ts";
import {
  createReceipt,
  findReceipt,
  isRefunded,
  parseReceipt,
  purchaseIdOf,
  purchaseStateOf,
  type Receipt,
  readablePurchaseSource,
  recordedAtOf,
  recordedKeyAt,
  sourceOfPurchase,
  updateReceipt,
} from "./receipts.ts";

export const PurchaseOutcomes = {
  ...GiveOutcomes,
  /** Another player, possibly one whose account is gone, got this receipt. */
  taken: "taken",
  /** The store refunded it; nothing is given unless the refund is reversed. */
  refunded: "refunded",
} as const;
export type PurchaseOutcome = (typeof PurchaseOutcomes)[keyof typeof PurchaseOutcomes];

export const RefundOutcomes = {
  /** Nobody holds it; the refund is noted and the receipt will not pay out. */
  remembered: "remembered",
  alreadyRefunded: "already-refunded",
  withdrawn: "withdrawn",
} as const;

export const ReversalOutcomes = {
  notRefunded: "not-refunded",
  /** Nothing had been given; `givePurchase` works again. */
  reopened: "reopened",
  /** The mark is gone, the player who had it too. */
  cleared: "cleared",
  restored: "restored",
} as const;

/** What the store says about a purchase; kept on the receipt. */
export type PurchaseDetails = {
  readonly platform?: PurchasePlatform;
  readonly productId?: string;
  /** Order or transaction id. A receipt unknown by its key is found by this one. */
  readonly transactionId?: string;
  readonly price?: { readonly milliunits: number; readonly currency: string };
  /** "sandbox" for a test purchase. */
  readonly environment?: PurchaseEnvironment;
  readonly purchaseKind?: PurchaseKind;
};

export type PurchaseRecord = {
  /** `purchaseIdOf(receipt)`; the receipt itself never leaves the server. */
  readonly purchaseId: string;
  /** null while open, after a refund that came first, and once the account is gone. */
  readonly userId: string | null;
  readonly platform: PurchasePlatform | null;
  readonly productId: string | null;
  readonly transactionId: string | null;
  /** `purchase:<platform>:<order number>`, to show to people. */
  readonly readableSource: string;
  readonly price: { readonly milliunits: number; readonly currency: string } | null;
  /** null while the store has not said, like `purchaseKind` and `isPaid`. */
  readonly environment: PurchaseEnvironment | null;
  readonly purchaseKind: PurchaseKind | null;
  readonly isPaid: boolean | null;
  readonly state: PurchaseState;
  /** Epoch milliseconds, like the other times; when the purchase became known. */
  readonly recordedAt: number;
  readonly givenAt: number | null;
  readonly refundedAt: number | null;
  readonly reversedAt: number | null;
};

export type PurchaseListRequest = PageRequest & {
  readonly purchaseId?: string;
  readonly userId?: string;
  readonly state?: PurchaseState;
  readonly productId?: string;
  readonly environment?: PurchaseEnvironment;
  /** `recordedAt` from this time on, epoch ms. */
  readonly from?: number;
  /** `recordedAt` before this time, epoch ms. */
  readonly to?: number;
  readonly oldestFirst?: boolean;
};

/** What a store or the booking says about a purchase, for the record alone: no grant changes. */
export type PurchaseChange =
  | { readonly change: "credited"; readonly userId: string }
  | { readonly change: "refunded" | "refund-reversed" };

export type AssignOutcome = PurchaseOutcome | "unknown-purchase";

export type PurchasePage = {
  readonly purchases: readonly PurchaseRecord[];
  readonly nextCursor: string | null;
};

export type MoveResult<Content> =
  | { readonly outcome: Exclude<PurchaseOutcome, typeof PurchaseOutcomes.taken> }
  | {
      readonly outcome: "moved";
      /** Who had it, to take the goods back; missing when that account is gone. */
      readonly previous?: AffectedGrant<Content>;
      /** What this account had from `joinPurchase`; the full content now holds it again. */
      readonly replaced?: AffectedGrant<Content>;
    };

export type AffectedGrant<Content> = {
  readonly userId: string;
  /** True when the player had already received it: the game takes it back or gives it again. */
  readonly wasClaimed: boolean;
  readonly content: Content;
};

export type RefundResult<Content> =
  | {
      readonly outcome: typeof RefundOutcomes.remembered | typeof RefundOutcomes.alreadyRefunded;
    }
  | ({
      readonly outcome: typeof RefundOutcomes.withdrawn;
      /** Further accounts that got it with `joinPurchase`. */
      readonly others?: readonly AffectedGrant<Content>[];
    } & AffectedGrant<Content>);

export type ReversalResult<Content> =
  | {
      readonly outcome:
        | typeof ReversalOutcomes.notRefunded
        | typeof ReversalOutcomes.reopened
        | typeof ReversalOutcomes.cleared;
    }
  | ({
      readonly outcome: typeof ReversalOutcomes.restored;
      readonly others?: readonly AffectedGrant<Content>[];
    } & AffectedGrant<Content>);

/**
 * The source of the grant of a purchase, as `importGrant` and `isGiven` take it and `claim`,
 * `waiting` and `list` hand it out. It names the hash of the receipt, never the receipt.
 */
export const purchaseSource = (receipt: string): string => sourceOfPurchase(purchaseIdOf(receipt));

export type PurchaseGrants<Content> = {
  /**
   * Credits a store receipt. A receipt pays out once across all players of the tenant, and never
   * after its refund was reported, even if that report came first.
   */
  readonly givePurchase: (
    ctx: GrantContext,
    userId: string,
    receipt: string,
    content: Content,
    details?: PurchaseDetails,
  ) => Promise<PurchaseOutcome>;
  /**
   * `givePurchase` for a durable purchase another account holds: this one gets `content` as well,
   * up to `maxAccounts` including the first. One payment then serves several accounts, so give only
   * what does no harm when shared.
   */
  readonly joinPurchase: (
    ctx: GrantContext,
    userId: string,
    receipt: string,
    content: Content,
    options: { readonly maxAccounts: number; readonly details?: PurchaseDetails },
  ) => Promise<PurchaseOutcome>;
  /**
   * `givePurchase` for a durable purchase another account holds: it moves here. Whoever can show the
   * store receipt can move it, as often as he likes; take the goods back from `previous`.
   */
  readonly movePurchase: (
    ctx: GrantContext,
    userId: string,
    receipt: string,
    content: Content,
    details?: PurchaseDetails,
  ) => Promise<MoveResult<Content>>;
  /** `givePurchase` for a purchase of `purchases`, such as an open one an operator assigns. */
  readonly assignPurchase: (
    ctx: GrantContext,
    userId: string,
    purchaseId: string,
    content: Content,
  ) => Promise<AssignOutcome>;
  /** Keeps a purchase visible that the store reported without saying whose it is. */
  readonly notePurchase: (
    ctx: GrantContext,
    receipt: string,
    details?: PurchaseDetails,
  ) => Promise<"noted" | "already-there">;
  /** Call it for every refund the store reports, known receipt or not. */
  readonly refundPurchase: (
    ctx: GrantContext,
    receipt: string,
    details?: PurchaseDetails,
  ) => Promise<RefundResult<Content>>;
  /** For a refund the store has taken back. */
  readonly reverseRefund: (
    ctx: GrantContext,
    receipt: string,
    details?: PurchaseDetails,
  ) => Promise<ReversalResult<Content>>;
  /** What is known about each purchase, the newest first. */
  readonly purchases: (ctx: GrantContext, request?: PurchaseListRequest) => Promise<PurchasePage>;
};

const cursorSchema = z.object({ key: z.string().min(1) });

export const affectedOf = <Content>(
  schema: z.ZodType<Content, Content>,
  userId: string,
  grant: GrantRow,
): AffectedGrant<Content> => ({
  userId,
  wasClaimed: grant.claimedAt !== null,
  content: schema.parse(grant.content),
});

async function lockHolders(ctx: GrantContext, known: Receipt): Promise<GrantRow[]> {
  const source = sourceOfPurchase(known.purchaseId);
  const holders = (await selectGrants(ctx, { source })).map((row) => row.userId);
  if (known.userId) holders.push(known.userId);
  for (const userId of [...new Set(holders)].sort(compareByCodepoint))
    await lockPlayer(ctx, userId);
  return selectGrants(ctx, { source });
}

export const detailColumns = ({
  platform,
  productId,
  transactionId,
  price,
  environment,
  purchaseKind,
}: PurchaseDetails = {}) => ({
  ...(platform !== undefined && { platform }),
  ...(productId !== undefined && { productId }),
  ...(transactionId !== undefined && { transactionId }),
  ...(price !== undefined && { priceMilliunits: price.milliunits, currency: price.currency }),
  ...(environment !== undefined && { environment }),
  ...(purchaseKind !== undefined && { purchaseKind }),
});

export function purchaseRecordOf(row: Receipt): PurchaseRecord {
  const { userId, platform, productId, priceMilliunits, currency, purchaseKind } = row;
  const { purchaseId, recordedKey } = row;
  if (!recordedKey) throw new Error(`Purchase record ${row.id} has no record time`);
  return {
    purchaseId,
    userId,
    platform: platform ?? null,
    productId: productId ?? null,
    transactionId: row.transactionId ?? null,
    readableSource: readablePurchaseSource(platform, row.transactionId),
    price: priceMilliunits != null && currency ? { milliunits: priceMilliunits, currency } : null,
    environment: row.environment ?? null,
    purchaseKind: purchaseKind ?? null,
    isPaid: purchaseKind ? purchaseKind === PurchaseKinds.regular : null,
    state: purchaseStateOf(row),
    recordedAt: recordedAtOf(recordedKey),
    givenAt: row.givenAt?.epochMilliseconds ?? null,
    refundedAt: row.refundedAt?.epochMilliseconds ?? null,
    reversedAt: row.reversedAt?.epochMilliseconds ?? null,
  };
}

// The period and the cursor both bound the one sort column.
function recordedRange({ from, to, oldestFirst }: PurchaseListRequest, after: string | undefined) {
  const before = [
    ...(to === undefined ? [] : [recordedKeyAt(to)]),
    ...(oldestFirst || after === undefined ? [] : [after]),
  ].sort(compareByCodepoint)[0];
  const range = {
    ...(from !== undefined && { gte: recordedKeyAt(from) }),
    ...(before !== undefined && { lt: before }),
    ...(oldestFirst && after !== undefined && { gt: after }),
  };
  return Object.keys(range).length > 0 ? { recordedKey: range } : {};
}

/**
 * Closes the record of a purchase for a game that books in its own tables. After `givePurchase`,
 * `refundPurchase` or `reverseRefund` there is nothing left to change.
 */
export async function settlePurchaseRecord(
  ctx: GrantContext,
  receipt: string,
  change: PurchaseChange,
  sent: PurchaseDetails,
): Promise<void> {
  const { purchaseId, details } = purchaseKeyOf(receipt, sent);
  const known = await lockPurchaseReceipt(ctx, purchaseId, details.transactionId);
  const now = ctx.tz.now();
  if (change.change === "credited") {
    await lockPlayer(ctx, change.userId);
    const spent = { userId: change.userId, givenAt: now, ...detailColumns(details) };
    // Also without a record: the store's own report may still arrive and must not open one.
    if (!known) await createReceipt(ctx, { purchaseId, ...spent }, now.epochMilliseconds);
    else if (!known.givenAt && !isRefunded(known)) await updateReceipt(ctx, known, spent);
    return;
  }
  if (!known) {
    // The purchase's report may come later and must not open a record the staff can still give.
    if (change.change === "refunded") {
      const refunded = { purchaseId, refundedAt: now, ...detailColumns(details) };
      await createReceipt(ctx, refunded, now.epochMilliseconds);
    }
    return;
  }
  if (isRefunded(known) === (change.change === "refunded")) return;
  const changes =
    change.change === "refunded" ? { refundedAt: now, reversedAt: null } : { reversedAt: now };
  await updateReceipt(ctx, known, changes);
}

export function createPurchaseGrants<Content>(
  schema: z.ZodType<Content, Content>,
): PurchaseGrants<Content> {
  function affectedGrants(known: Receipt, grants: readonly GrantRow[]) {
    const holder = grants.find((grant) => grant.userId === known.userId) ?? grants[0];
    if (!holder) return undefined;
    const others = grants
      .filter((grant) => grant !== holder)
      .map((grant) => affectedOf(schema, grant.userId, grant));
    return { ...affectedOf(schema, holder.userId, holder), ...(others.length > 0 && { others }) };
  }

  async function lockPurchase(
    ctx: GrantContext,
    userId: string,
    receipt: string,
    sent: PurchaseDetails | undefined,
  ) {
    const { purchaseId, details } = purchaseKeyOf(receipt, sent);
    const known = await lockPurchaseReceipt(ctx, purchaseId, details.transactionId);
    await lockPlayer(ctx, userId);
    return { known, purchaseId, details };
  }

  async function creditPurchase(
    ctx: GrantContext,
    locked: Awaited<ReturnType<typeof lockPurchase>>,
    userId: string,
    content: Content,
  ): Promise<PurchaseOutcome> {
    const { known, purchaseId, details } = locked;
    if (known && isRefunded(known)) return PurchaseOutcomes.refunded;
    if (known?.givenAt) {
      return known.userId === userId ? PurchaseOutcomes.alreadyGiven : PurchaseOutcomes.taken;
    }
    const source = sourceOfPurchase(known?.purchaseId ?? purchaseId);
    const status = GameGrantStatuses.waiting;
    await createGrant(ctx, { userId, source, content, status });
    const given = { userId, givenAt: ctx.tz.now(), ...detailColumns(details) };
    if (known) await updateReceipt(ctx, known, given);
    else await createReceipt(ctx, { purchaseId, ...given }, given.givenAt.epochMilliseconds);
    return PurchaseOutcomes.given;
  }

  return {
    async givePurchase(ctx, userId, receipt, content, details) {
      const parsed = schema.parse(content);
      const locked = await lockPurchase(ctx, userId, receipt, details);
      return creditPurchase(ctx, locked, userId, parsed);
    },

    async assignPurchase(ctx, userId, purchaseId, content) {
      const parsed = schema.parse(content);
      const noted = await findReceipt(ctx, purchaseId);
      if (!noted) return "unknown-purchase";
      const details = { transactionId: noted.transactionId ?? undefined };
      const known = await lockPurchaseReceipt(ctx, purchaseId, details.transactionId);
      await lockPlayer(ctx, userId);
      return creditPurchase(ctx, { known, purchaseId, details }, userId, parsed);
    },

    async joinPurchase(ctx, userId, receipt, content, { maxAccounts, details }) {
      if (!Number.isInteger(maxAccounts) || maxAccounts < 1) {
        throw new UnprocessableError("invalid_max_accounts");
      }
      const parsed = schema.parse(content);
      const locked = await lockPurchase(ctx, userId, receipt, details);
      const { known } = locked;
      const outcome = await creditPurchase(ctx, locked, userId, parsed);
      if (outcome !== PurchaseOutcomes.taken || !known) return outcome;
      const source = sourceOfPurchase(known.purchaseId);
      if (await findGrant(ctx, userId, source)) return PurchaseOutcomes.alreadyGiven;
      if ((await selectGrants(ctx, { source })).length >= maxAccounts) return outcome;
      const status = GameGrantStatuses.waiting;
      await createGrant(ctx, { userId, source, content: parsed, status });
      return PurchaseOutcomes.given;
    },

    async movePurchase(ctx, userId, receipt, content, details) {
      const parsed = schema.parse(content);
      const key = purchaseKeyOf(receipt, details);
      const known = await lockPurchaseReceipt(ctx, key.purchaseId, key.details.transactionId);
      // both players in the order of lockHolders, or two opposite moves deadlock
      const players = [userId, ...(known?.userId ? [known.userId] : [])];
      for (const player of [...new Set(players)].sort(compareByCodepoint))
        await lockPlayer(ctx, player);
      const locked = { known, ...key };
      const outcome = await creditPurchase(ctx, locked, userId, parsed);
      if (outcome !== PurchaseOutcomes.taken) return { outcome };
      if (!known) return { outcome: PurchaseOutcomes.alreadyGiven };
      const source = sourceOfPurchase(known.purchaseId);
      const holder = known.userId;
      // the receipt is another account's, so what this one holds of it can only come from joinPurchase
      const joined = await findGrant(ctx, userId, source);
      // set aside, not deleted: that would force every caller to be a high-risk handler
      if (joined) {
        const readable = readablePurchaseSource(known.platform, known.transactionId);
        await updateGrant(ctx, joined, {
          source: `replaced-join:${joined.id}:${readable}`,
          status: GameGrantStatuses.withdrawn,
        });
      }
      const grant = holder ? await findGrant(ctx, holder, source) : undefined;
      const status = GameGrantStatuses.waiting;
      if (grant) {
        await updateGrant(ctx, grant, { userId, status, claimedAt: null, content: parsed });
      } else await createGrant(ctx, { userId, source, content: parsed, status });
      await updateReceipt(ctx, known, { userId, ...detailColumns(locked.details) });
      return {
        outcome: "moved",
        ...(holder && grant && { previous: affectedOf(schema, holder, grant) }),
        ...(joined && { replaced: affectedOf(schema, userId, joined) }),
      };
    },

    async notePurchase(ctx, receipt, sent) {
      const { purchaseId, details } = purchaseKeyOf(receipt, sent);
      if (await lockPurchaseReceipt(ctx, purchaseId, details.transactionId)) return "already-there";
      const recordedAt = ctx.tz.now().epochMilliseconds;
      await createReceipt(ctx, { purchaseId, ...detailColumns(details) }, recordedAt);
      return "noted";
    },

    async refundPurchase(ctx, receipt, sent) {
      const { purchaseId, details } = purchaseKeyOf(receipt, sent);
      const known = await lockPurchaseReceipt(ctx, purchaseId, details.transactionId);
      const refunded = { refundedAt: ctx.tz.now(), reversedAt: null };
      if (!known) {
        await createReceipt(
          ctx,
          { purchaseId, ...refunded, ...detailColumns(details) },
          refunded.refundedAt.epochMilliseconds,
        );
        return { outcome: RefundOutcomes.remembered };
      }
      const grants = await lockHolders(ctx, known);
      if (isRefunded(known)) return { outcome: RefundOutcomes.alreadyRefunded };
      await updateReceipt(ctx, known, refunded);
      for (const grant of grants) {
        await updateGrant(ctx, grant, { status: GameGrantStatuses.withdrawn });
      }
      const affected = affectedGrants(known, grants);
      return affected
        ? { outcome: RefundOutcomes.withdrawn, ...affected }
        : { outcome: RefundOutcomes.remembered };
    },

    async reverseRefund(ctx, receipt, sent) {
      const { purchaseId, details } = purchaseKeyOf(receipt, sent);
      const known = await lockPurchaseReceipt(ctx, purchaseId, details.transactionId);
      if (!known || !isRefunded(known)) return { outcome: ReversalOutcomes.notRefunded };
      const grants = await lockHolders(ctx, known);
      await updateReceipt(ctx, known, { reversedAt: ctx.tz.now() });
      if (!known.givenAt) return { outcome: ReversalOutcomes.reopened };
      for (const grant of grants) {
        const status =
          grant.claimedAt === null ? GameGrantStatuses.waiting : GameGrantStatuses.claimed;
        await updateGrant(ctx, grant, { status });
      }
      const affected = affectedGrants(known, grants);
      return affected
        ? { outcome: ReversalOutcomes.restored, ...affected }
        : { outcome: ReversalOutcomes.cleared };
    },

    async purchases(ctx, request = {}) {
      const { purchaseId, userId, state, productId, environment, oldestFirst } = request;
      const size = pageSizeOf(request.limit);
      const after =
        request.cursor === undefined ? undefined : decodeCursor(cursorSchema, request.cursor).key;
      const rows = await ctx.db.selectMany(
        gameReceiptTable,
        {
          tenantId: ctx.db.tenantId,
          ...(purchaseId !== undefined && { purchaseId }),
          ...(userId !== undefined && { userId }),
          ...(state !== undefined && { state }),
          ...(productId !== undefined && { productId }),
          ...(environment !== undefined && { environment }),
          ...recordedRange(request, after),
        },
        {
          orderBy: [{ col: "recordedKey", direction: oldestFirst ? "asc" : "desc" }],
          limit: size + 1,
        },
      );
      const page = rows.slice(0, size).map(parseReceipt);
      const last = page.at(-1)?.recordedKey;
      return {
        purchases: page.map(purchaseRecordOf),
        nextCursor: rows.length > size && last ? encodeCursor({ key: last }) : null,
      };
    },
  };
}

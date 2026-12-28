import {
  defineFeature,
  type FeatureDefinition,
  SYSTEM_ROLE,
} from "@cosmicdrift/kumiko-framework/engine";
import { reraiseAsKumikoError, UnprocessableError } from "@cosmicdrift/kumiko-framework/errors";
import { compareByCodepoint } from "@cosmicdrift/kumiko-framework/utils";
import * as z from "zod";
import { decodeCursor, encodeCursor, ownTenant, type PageRequest, pageSizeOf } from "../paging.ts";
import {
  GAME_GRANTS_FEATURE,
  type GameGrantStatus,
  GameGrantStatuses,
  gameGrantEntity,
  gameGrantExecutor,
  gameReceiptEntity,
  gameReceiptExecutor,
  gameReceiptTable,
  MAX_GRANT_SOURCE_LENGTH,
  PURCHASE_SOURCE_PREFIX,
  PurchaseEnvironments,
  PurchaseKinds,
  PurchasePlatforms,
} from "./entity.ts";
import {
  createGrant,
  findGrant,
  type GiveOutcome,
  GiveOutcomes,
  type GrantContext,
  type GrantImportContext,
  type GrantRow,
  instantOf,
  lockPlayer,
  lockPurchaseReceipt,
  selectGrants,
  systemOf,
  updateGrant,
} from "./grant-store.ts";
import {
  createPurchaseGrants,
  detailColumns,
  type PurchaseDetails,
  type PurchaseGrants,
  purchaseSource,
  settlePurchaseRecord,
} from "./purchases.ts";
import {
  createReceipt,
  detachReceipt,
  findReceipt,
  isRefunded,
  purchaseIdOf,
  purchaseIdsIn,
  type Receipt,
  readableSourcesOf,
  sourceOfPurchase,
  updateReceipt,
} from "./receipts.ts";

const CLAIM_PAGE = 200;

export type ImportGrantRequest<Content> = {
  /**
   * Purchases only may leave it out, for a paid purchase without a known account: nothing is given.
   * With `givenAt` it was already paid out, as for a deleted account, and stays spent; without, it
   * is open like one a store reported.
   */
  readonly userId?: string | undefined;
  /**
   * For a purchase `purchaseSource(receipt)` or the former `purchase:<ios|android>:<store key>`,
   * which is hashed here; the receipt is then spent as well.
   */
  readonly source: string;
  readonly content: Content;
  /** Purchases only: when the receipt was credited, epoch ms. Default `claimedAt`, else now. */
  readonly givenAt?: number;
  /** Purchases only: the store already refunded it; the grant is taken over as withdrawn. */
  readonly refundedAt?: number;
  /** Purchases only. */
  readonly purchase?: PurchaseDetails;
} & (
  | { readonly status: typeof GameGrantStatuses.waiting }
  | { readonly status: typeof GameGrantStatuses.claimed; readonly claimedAt: number }
);

export const ImportGrantOutcomes = {
  imported: "imported",
  alreadyThere: "already-there",
  /** The receipt belongs to another player. */
  taken: "taken",
  /** The receipt is noted as refunded; nothing was given. */
  refunded: "refunded",
} as const;
export type ImportGrantOutcome = (typeof ImportGrantOutcomes)[keyof typeof ImportGrantOutcomes];

export type ClaimedGrant<Content> = {
  /** The key to compare and pass back; for a purchase it names only a hash. */
  readonly source: string;
  /** What to show to people: `purchase:<platform>:<order number>` for a purchase. */
  readonly readableSource: string;
  readonly content: Content;
};

export type GrantRecord<Content> = ClaimedGrant<Content> & {
  readonly id: string;
  readonly userId: string;
  readonly status: GameGrantStatus;
  /** Epoch milliseconds; null if never claimed. */
  readonly claimedAt: number | null;
};

export type GrantListRequest = PageRequest & {
  /** Without it the grants of all players. */
  readonly userId?: string;
  readonly sourcePrefix?: string;
};

export type GrantPage<Content> = {
  readonly grants: readonly GrantRecord<Content>[];
  /** Pass it back to get the next page; null after the last one. */
  readonly nextCursor: string | null;
};

export type WithdrawResult<Content> =
  | { readonly outcome: "not-given" }
  | {
      readonly outcome: "withdrawn" | "already-withdrawn";
      /** True when the player had already received it: taking it back is up to the game. */
      readonly wasClaimed: boolean;
      readonly content: Content;
    };

export type GameGrants<Content> = PurchaseGrants<Content> & {
  readonly feature: FeatureDefinition;
  /**
   * Records the grant once per player and source; repeating the call changes nothing. Not for
   * purchases, which go through `givePurchase`. A source longer than
   * {@link MAX_GRANT_SOURCE_LENGTH} or starting with {@link PURCHASE_SOURCE_PREFIX} throws.
   */
  readonly give: (
    ctx: GrantContext,
    userId: string,
    source: string,
    content: Content,
  ) => Promise<GiveOutcome>;
  /**
   * For server-side migration only: takes over a grant of a running game with its state, so that
   * the same source is not given a second time. Repeating it changes nothing.
   */
  readonly importGrant: (
    ctx: GrantImportContext,
    request: ImportGrantRequest<Content>,
  ) => Promise<ImportGrantOutcome>;
  /** True also for claimed and withdrawn grants. */
  readonly isGiven: (ctx: GrantContext, userId: string, source: string) => Promise<boolean>;
  /** What waits for a player, without claiming it. */
  readonly waiting: (
    ctx: GrantContext,
    userId: string,
  ) => Promise<readonly ClaimedGrant<Content>[]>;
  /** Hands the signed-in player everything that waits for him, each grant only once. */
  readonly claim: (ctx: GrantContext) => Promise<readonly ClaimedGrant<Content>[]>;
  /** Takes a grant back. A source that was never given is not remembered; refunds of purchases
   * go through `refundPurchase`, which is. */
  readonly withdraw: (
    ctx: GrantContext,
    userId: string,
    source: string,
  ) => Promise<WithdrawResult<Content>>;
  /** Grants of every status, in a stable order. */
  readonly list: (ctx: GrantContext, request?: GrantListRequest) => Promise<GrantPage<Content>>;
  /**
   * Exchanges two players' grants whose source starts with the prefix, status and claim time
   * included; `moved` counts the grants that changed.
   */
  readonly swap: (
    ctx: GrantContext,
    firstUserId: string,
    secondUserId: string,
    sourcePrefix: string,
  ) => Promise<{ readonly moved: number }>;
  /**
   * Erases all grants of a player; `gameGrantsUserDataFeature` does it on account deletion. The
   * calling handler must declare `agent: { risk: "high" }`, the framework refuses it otherwise.
   */
  readonly forget: (ctx: GrantContext, userId: string) => Promise<void>;
};

const cursorSchema = z.object({ id: z.uuid() });
const PURCHASE_ID = /^[0-9a-f]{64}$/;
// the form games used before receipts were stored as hashes
const FORMER_PURCHASE_SOURCE = /^purchase:((?:ios|android):[^:]+)$/;

const openPurchaseSchema = z.object({
  receipt: z.string().min(1),
  platform: z.enum(PurchasePlatforms).optional(),
  productId: z.string().optional(),
  transactionId: z.string().optional(),
  price: z.object({ milliunits: z.number(), currency: z.string() }).optional(),
  environment: z.enum(PurchaseEnvironments).optional(),
  purchaseKind: z.enum(PurchaseKinds).optional(),
});

const settlePurchaseSchema = z.discriminatedUnion("change", [
  openPurchaseSchema.extend({ change: z.literal("credited"), userId: z.string().min(1) }),
  openPurchaseSchema.extend({ change: z.enum(["refunded", "refund-reversed"]) }),
]);

// Old rows of a game may hold the Google token as transaction id; no store answer says so at import.
function withoutStoredToken(
  purchase: PurchaseDetails | undefined,
  purchaseId: string | null,
): PurchaseDetails {
  const sent = purchase?.transactionId;
  if (sent === undefined || purchase?.platform === "ios" || sent.startsWith("GPA.")) {
    return { ...purchase };
  }
  const isToken = [sent, `android:${sent}`].some((receipt) => purchaseIdOf(receipt) === purchaseId);
  return { ...purchase, ...(isToken && { transactionId: undefined }) };
}

// undefined: the receipt is still free to be given to this player
function settledOutcome(known: Receipt, userId: string) {
  if (known.givenAt) {
    return known.userId === userId ? ImportGrantOutcomes.alreadyThere : ImportGrantOutcomes.taken;
  }
  return isRefunded(known) ? ImportGrantOutcomes.refunded : undefined;
}

// A purchase nobody could be credited with: only its receipt is kept.
async function importUnownedReceipt(
  ctx: GrantImportContext,
  receipt: Parameters<typeof createReceipt>[1],
  recordedAt: number | undefined,
) {
  await createReceipt(ctx, receipt, recordedAt ?? ctx.tz.now().epochMilliseconds);
  return ImportGrantOutcomes.imported;
}

function assertSource(source: string): void {
  const isPurchase = source.startsWith(PURCHASE_SOURCE_PREFIX);
  if (isPurchase || source.length > MAX_GRANT_SOURCE_LENGTH) {
    throw new UnprocessableError("invalid_source");
  }
}

async function moveReceipt(
  ctx: GrantContext,
  source: string,
  newOwnerOf: ReadonlyMap<string, string>,
): Promise<void> {
  if (!source.startsWith(PURCHASE_SOURCE_PREFIX)) return;
  const receipt = await findReceipt(ctx, source.slice(PURCHASE_SOURCE_PREFIX.length));
  // another owner: these grants only joined the purchase
  const owner = receipt?.userId ? newOwnerOf.get(receipt.userId) : undefined;
  if (receipt && owner) await updateReceipt(ctx, receipt, { userId: owner });
}

const exchangeableOf = ({ content, status, claimedAt }: GrantRow) => ({
  content,
  status,
  claimedAt: claimedAt === null ? null : instantOf(claimedAt),
});

async function readableSourcesFor(ctx: GrantContext, sources: readonly string[]) {
  const purchaseIds = purchaseIdsIn(sources);
  return readableSourcesOf(
    purchaseIds.length === 0
      ? []
      : await ctx.db.selectMany(gameReceiptTable, {
          tenantId: ctx.db.tenantId,
          purchaseId: purchaseIds,
        }),
  );
}

function listWaiting(ctx: GrantContext, userId: string, cursor?: string) {
  return gameGrantExecutor.list(
    {
      filters: [
        ownTenant(ctx.db.tenantId),
        { field: "userId", op: "eq", value: userId },
        { field: "status", op: "eq", value: GameGrantStatuses.waiting },
      ],
      limit: CLAIM_PAGE,
      ...(cursor !== undefined && { cursor }),
    },
    systemOf(ctx),
    ctx.db,
  );
}

/**
 * Every function runs in the transaction of the calling handler, so a grant and what caused it
 * succeed or fail together. `content` is stored and returned as is; keep personal data out of it.
 */
export function createGameGrants<Content extends Record<string, unknown>>(options: {
  readonly content: z.ZodType<Content, Content>;
}): GameGrants<Content> {
  const purchases = createPurchaseGrants(options.content);
  const feature = defineFeature(GAME_GRANTS_FEATURE, (r) => {
    r.describe(
      "One-time grants to players: a reward, the content of a purchase or a gift is recorded once per player and source, even when the same trigger arrives twice, waits until the player claims it and can be withdrawn after a refund. A store receipt pays out once across all players and never after its refund was reported. Its one handler records a purchase a store reported without naming a player; otherwise the game calls `give`, `givePurchase`, `refundPurchase`, `isGiven`, `waiting`, `claim` and `withdraw` of `createGameGrants` from its own handlers and defines what a grant contains.",
    );
    r.uiHints({ displayLabel: "Game Grants", category: "operations", recommended: false });
    r.entity(gameGrantEntity);
    r.entity(gameReceiptEntity);
    r.writeHandler({
      name: "note-open",
      dispatchOnly: true,
      description: "Records a purchase a store reported without naming a player of this tenant",
      schema: openPurchaseSchema,
      access: { roles: [SYSTEM_ROLE] },
      agent: { expose: false },
      handler: async (event, ctx) => {
        const { receipt, ...details } = event.payload;
        await purchases.notePurchase(ctx, receipt, details);
        return { isSuccess: true as const, data: {} };
      },
    });
    r.writeHandler({
      name: "settle-note",
      dispatchOnly: true,
      description: "Closes the record of a purchase that was credited or refunded",
      schema: settlePurchaseSchema,
      access: { roles: [SYSTEM_ROLE] },
      agent: { expose: false },
      handler: async (event, ctx) => {
        const { receipt, platform, productId, transactionId, price } = event.payload;
        const { environment, purchaseKind } = event.payload;
        const change =
          event.payload.change === "credited"
            ? { change: event.payload.change, userId: event.payload.userId }
            : { change: event.payload.change };
        const details = { platform, productId, transactionId, price, environment, purchaseKind };
        await settlePurchaseRecord(ctx, receipt, change, details);
        return { isSuccess: true as const, data: {} };
      },
    });
  });

  return {
    ...purchases,
    feature,

    async give(ctx, userId, source, content) {
      assertSource(source);
      const parsed = options.content.parse(content);
      await lockPlayer(ctx, userId);
      if (await findGrant(ctx, userId, source)) return GiveOutcomes.alreadyGiven;
      const status = GameGrantStatuses.waiting;
      await createGrant(ctx, { userId, source, content: parsed, status });
      return GiveOutcomes.given;
    },

    async importGrant(ctx, request) {
      const { userId, refundedAt, purchase } = request;
      const formerReceipt = FORMER_PURCHASE_SOURCE.exec(request.source)?.[1];
      const source = formerReceipt === undefined ? request.source : purchaseSource(formerReceipt);
      const content = options.content.parse(request.content);
      const purchaseId = source.startsWith(PURCHASE_SOURCE_PREFIX)
        ? source.slice(PURCHASE_SOURCE_PREFIX.length)
        : null;
      if (purchaseId === null) assertSource(source);
      // a receipt written after the prefix would be stored readable, token and all
      else if (!PURCHASE_ID.test(purchaseId)) throw new UnprocessableError("invalid_source");
      const details = withoutStoredToken(purchase, purchaseId);
      const known =
        purchaseId === null
          ? undefined
          : await lockPurchaseReceipt(ctx, purchaseId, details.transactionId);
      const givenAtRequested =
        request.givenAt === undefined ? undefined : instantOf(request.givenAt);
      const refunded = refundedAt !== undefined && { refundedAt: instantOf(refundedAt) };
      if (userId === undefined) {
        if (purchaseId === null) throw new UnprocessableError("invalid_source");
        if (known) return ImportGrantOutcomes.alreadyThere;
        const times = { ...(givenAtRequested && { givenAt: givenAtRequested }), ...refunded };
        const recordedAt = request.givenAt ?? refundedAt;
        const unowned = { purchaseId, ...times, ...detailColumns(details) };
        return importUnownedReceipt(ctx, unowned, recordedAt);
      }
      await lockPlayer(ctx, userId);
      const settled = known && settledOutcome(known, userId);
      if (settled) return settled;
      // the receipt may be known under another key; a refund looks for the grant under that one
      const grantSource = known ? sourceOfPurchase(known.purchaseId) : source;
      if (await findGrant(ctx, userId, grantSource)) return ImportGrantOutcomes.alreadyThere;
      const claimedAt =
        request.status === GameGrantStatuses.claimed ? instantOf(request.claimedAt) : undefined;
      const status = refundedAt === undefined ? request.status : GameGrantStatuses.withdrawn;
      const times = claimedAt && { claimedAt };
      await createGrant(ctx, { userId, source: grantSource, content, status, ...times });
      if (purchaseId !== null) {
        const givenAt = givenAtRequested ?? claimedAt ?? ctx.tz.now();
        const spent = { userId, givenAt, ...refunded, ...detailColumns(details) };
        if (known) await updateReceipt(ctx, known, spent);
        else await createReceipt(ctx, { purchaseId, ...spent }, givenAt.epochMilliseconds);
      }
      return ImportGrantOutcomes.imported;
    },

    async isGiven(ctx, userId, source) {
      return (await findGrant(ctx, userId, source)) !== undefined;
    },

    async waiting(ctx, userId) {
      const waiting: ClaimedGrant<Content>[] = [];
      let cursor: string | undefined;
      do {
        const page = await listWaiting(ctx, userId, cursor);
        const readable = await readableSourcesFor(
          ctx,
          page.rows.map((row) => String(row.source)),
        );
        for (const { source, content } of page.rows) {
          waiting.push({
            source: String(source),
            readableSource: readable(String(source)),
            content: options.content.parse(content),
          });
        }
        cursor = page.nextCursor ?? undefined;
      } while (cursor !== undefined);
      return waiting;
    },

    async claim(ctx) {
      await lockPlayer(ctx, ctx.user.id);
      const claimed: ClaimedGrant<Content>[] = [];
      let pageSize: number;
      do {
        // no cursor: claimed rows drop out of the filter
        const page = await listWaiting(ctx, ctx.user.id);
        pageSize = page.rows.length;
        const readable = await readableSourcesFor(
          ctx,
          page.rows.map((row) => String(row.source)),
        );
        for (const { id, version, source, content } of page.rows) {
          const updated = await gameGrantExecutor.update(
            {
              id,
              version,
              changes: { status: GameGrantStatuses.claimed, claimedAt: ctx.tz.now() },
            },
            systemOf(ctx),
            ctx.db,
          );
          if (!updated.isSuccess) throw reraiseAsKumikoError(updated.error);
          claimed.push({
            source: String(source),
            readableSource: readable(String(source)),
            content: options.content.parse(content),
          });
        }
      } while (pageSize === CLAIM_PAGE);
      return claimed;
    },

    async withdraw(ctx, userId, source) {
      assertSource(source);
      await lockPlayer(ctx, userId);
      const grant = await findGrant(ctx, userId, source);
      if (!grant) return { outcome: "not-given" };
      const taken = {
        wasClaimed: grant.claimedAt != null,
        content: options.content.parse(grant.content),
      };
      if (grant.status === GameGrantStatuses.withdrawn) {
        return { outcome: "already-withdrawn", ...taken };
      }
      const updated = await gameGrantExecutor.update(
        {
          id: grant.id,
          version: grant.version,
          changes: { status: GameGrantStatuses.withdrawn },
        },
        systemOf(ctx),
        ctx.db,
      );
      if (!updated.isSuccess) throw reraiseAsKumikoError(updated.error);
      return { outcome: "withdrawn", ...taken };
    },

    async list(ctx, request = {}) {
      const size = pageSizeOf(request.limit);
      const after =
        request.cursor === undefined ? undefined : decodeCursor(cursorSchema, request.cursor);
      // One more than asked for tells whether another page follows.
      const rows = await selectGrants(
        ctx,
        { userId: request.userId, sourcePrefix: request.sourcePrefix, afterId: after?.id },
        size + 1,
      );
      const page = rows.slice(0, size);
      const last = page.at(-1);
      const readable = await readableSourcesFor(
        ctx,
        page.map((row) => row.source),
      );
      return {
        grants: page.map(({ id, userId, source, content, status, claimedAt }) => ({
          id,
          userId,
          source,
          readableSource: readable(source),
          content: options.content.parse(content),
          status,
          claimedAt,
        })),
        nextCursor: rows.length > size && last ? encodeCursor({ id: last.id }) : null,
      };
    },

    async swap(ctx, firstUserId, secondUserId, sourcePrefix) {
      // An empty prefix would exchange everything, which a forgotten value should not do.
      if (sourcePrefix === "") throw new UnprocessableError("invalid_source_prefix");
      if (firstUserId === secondUserId) return { moved: 0 };
      for (const userId of [firstUserId, secondUserId].sort(compareByCodepoint))
        await lockPlayer(ctx, userId);
      const first = await selectGrants(ctx, { userId: firstUserId, sourcePrefix });
      const second = await selectGrants(ctx, { userId: secondUserId, sourcePrefix });
      const toSecond = new Map([[firstUserId, secondUserId]]);
      const toFirst = new Map([[secondUserId, firstUserId]]);
      const exchanged = new Map([...toSecond, ...toFirst]);
      const secondBySource = new Map(second.map((row) => [row.source, row]));
      for (const row of first) {
        const counterpart = secondBySource.get(row.source);
        if (!counterpart) {
          await updateGrant(ctx, row, { userId: secondUserId });
          await moveReceipt(ctx, row.source, toSecond);
          continue;
        }
        // Both have the source: changing the owners would break the unique index half way.
        secondBySource.delete(row.source);
        await updateGrant(ctx, row, exchangeableOf(counterpart));
        await updateGrant(ctx, counterpart, exchangeableOf(row));
        await moveReceipt(ctx, row.source, exchanged);
      }
      for (const row of secondBySource.values()) {
        await updateGrant(ctx, row, { userId: firstUserId });
        await moveReceipt(ctx, row.source, toFirst);
      }
      return { moved: first.length + second.length };
    },

    async forget(ctx, userId) {
      await lockPlayer(ctx, userId);
      for (const { id } of await selectGrants(ctx, { userId })) {
        const forgotten = await gameGrantExecutor.forget({ id }, systemOf(ctx), ctx.db);
        if (!forgotten.isSuccess) throw reraiseAsKumikoError(forgotten.error);
      }
      const receipts = await ctx.db.selectMany(gameReceiptTable, {
        tenantId: ctx.db.tenantId,
        userId,
      });
      for (const row of receipts) {
        await detachReceipt(gameReceiptExecutor, row, systemOf(ctx), ctx.db);
      }
    },
  };
}

import type { TenantDb } from "@cosmicdrift/kumiko-framework/db";
import { createSystemUser, type HandlerContext } from "@cosmicdrift/kumiko-framework/engine";
import { reraiseAsKumikoError, UnprocessableError } from "@cosmicdrift/kumiko-framework/errors";
import { getTemporal } from "@cosmicdrift/kumiko-framework/time";
import * as z from "zod";
import { ownTenant } from "../paging.ts";
import {
  type GameGrantStatus,
  GameGrantStatuses,
  gameGrantExecutor,
  gameGrantTable,
  MAX_GRANT_RECEIPT_LENGTH,
} from "./entity.ts";
import type { PurchaseDetails } from "./purchases.ts";
import { findPurchase, findReceipt, purchaseIdOf, type Receipt } from "./receipts.ts";

const GRANT_LOCK_NAMESPACE = 0x67_67_72_74; // 'ggrt'
const RECEIPT_LOCK_NAMESPACE = 0x67_67_72_63; // 'ggrc'
const TRANSACTION_LOCK_NAMESPACE = 0x67_67_72_69; // 'ggri'

export type GrantContext = Pick<HandlerContext, "db" | "tz" | "user">;
/** A job's context, or a handler's. */
export type GrantImportContext = Pick<HandlerContext, "tz"> & { readonly db: TenantDb };

export const GiveOutcomes = {
  given: "given",
  alreadyGiven: "already-given",
} as const;
export type GiveOutcome = (typeof GiveOutcomes)[keyof typeof GiveOutcomes];

export const systemOf = (ctx: GrantImportContext) => createSystemUser(ctx.db.tenantId);

// The unique index alone would not do: its violation aborts the caller's whole transaction.
export const lockPlayer = (ctx: GrantImportContext, userId: string) =>
  ctx.db.advisoryXactLock(GRANT_LOCK_NAMESPACE, userId);

const grantRowSchema = z.object({
  id: z.string(),
  version: z.number(),
  userId: z.string(),
  source: z.string(),
  content: z.unknown(),
  status: z.enum(GameGrantStatuses),
  claimedAt: z
    .unknown()
    .transform((value) =>
      value === null || value === undefined
        ? null
        : getTemporal().Instant.from(String(value)).epochMilliseconds,
    ),
});

export async function findGrant(ctx: GrantImportContext, userId: string, source: string) {
  const page = await gameGrantExecutor.list(
    {
      filters: [
        ownTenant(ctx.db.tenantId),
        { field: "userId", op: "eq", value: userId },
        { field: "source", op: "eq", value: source },
      ],
      limit: 1,
    },
    systemOf(ctx),
    ctx.db,
  );
  const row = page.rows[0];
  return row ? grantRowSchema.parse(row) : undefined;
}

export async function selectGrants(
  ctx: GrantContext,
  where: {
    readonly userId?: string;
    readonly source?: string;
    readonly sourcePrefix?: string;
    readonly afterId?: string;
  },
  limit?: number,
) {
  const { userId, source, sourcePrefix, afterId } = where;
  const rows = await ctx.db.selectMany(
    gameGrantTable,
    {
      tenantId: ctx.db.tenantId,
      ...(userId !== undefined && { userId }),
      ...(source !== undefined && { source }),
      ...(sourcePrefix !== undefined && { source: { startsWith: sourcePrefix } }),
      ...(afterId !== undefined && { id: { gt: afterId } }),
    },
    { orderBy: [{ col: "id", direction: "asc" }], ...(limit !== undefined && { limit }) },
  );
  return rows.map((row) => grantRowSchema.parse(row));
}

export type GrantRow = Awaited<ReturnType<typeof selectGrants>>[number];

export async function updateGrant(
  ctx: GrantContext,
  row: Pick<GrantRow, "id" | "version">,
  changes: Record<string, unknown>,
) {
  const updated = await gameGrantExecutor.update(
    { id: row.id, version: row.version, changes },
    systemOf(ctx),
    ctx.db,
  );
  if (!updated.isSuccess) throw reraiseAsKumikoError(updated.error);
}

/** All that is kept of a receipt: its hash. */
export function purchaseKeyOf<Details extends PurchaseDetails>(receipt: string, details?: Details) {
  if (receipt === "" || receipt.length > MAX_GRANT_RECEIPT_LENGTH) {
    throw new UnprocessableError("invalid_receipt");
  }
  return { purchaseId: purchaseIdOf(receipt), details: { ...details } };
}

async function lockReceipt(ctx: GrantImportContext, purchaseId: string): Promise<void> {
  await ctx.db.advisoryXactLock(RECEIPT_LOCK_NAMESPACE, purchaseId);
}

/**
 * Locks and reads a purchase, also one stored under another key. Always before the player's lock.
 * The order is transaction id, given key, stored key: whoever holds a stored key waits for no
 * further receipt lock, so two calls cannot wait for each other.
 */
export async function lockPurchaseReceipt(
  ctx: GrantImportContext,
  purchaseId: string,
  transactionId: string | undefined,
): Promise<Receipt | undefined> {
  // two unknown keys of one transaction must not both be created
  if (transactionId) await ctx.db.advisoryXactLock(TRANSACTION_LOCK_NAMESPACE, transactionId);
  await lockReceipt(ctx, purchaseId);
  const known = await findPurchase(ctx, purchaseId, transactionId);
  if (!known || known.purchaseId === purchaseId) return known;
  await lockReceipt(ctx, known.purchaseId);
  return findReceipt(ctx, known.purchaseId);
}

export async function createGrant(
  ctx: GrantImportContext,
  grant: {
    readonly userId: string;
    readonly source: string;
    readonly content: unknown;
    readonly status: GameGrantStatus;
    readonly claimedAt?: Instant;
  },
) {
  const created = await gameGrantExecutor.create(grant, systemOf(ctx), ctx.db);
  if (!created.isSuccess) throw reraiseAsKumikoError(created.error);
}

export type Instant = ReturnType<typeof instantOf>;
export const instantOf = (epochMs: number) => getTemporal().Instant.fromEpochMilliseconds(epochMs);

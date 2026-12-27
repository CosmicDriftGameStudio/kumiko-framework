import { hashOpaqueTokenSync } from "@cosmicdrift/kumiko-framework/crypto";
import type { createEventStoreExecutor, DbRow, TenantDb } from "@cosmicdrift/kumiko-framework/db";
import { createSystemUser, type SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { reraiseAsKumikoError } from "@cosmicdrift/kumiko-framework/errors";
import { getTemporal } from "@cosmicdrift/kumiko-framework/time";
import * as z from "zod";
import {
  gameReceiptExecutor,
  gameReceiptTable,
  PURCHASE_SOURCE_PREFIX,
  PurchaseEnvironments,
  PurchaseKinds,
  PurchasePlatforms,
  type PurchaseState,
  PurchaseStates,
} from "./entity.ts";

type ReceiptContext = { readonly db: TenantDb };

const timeSchema = z
  .unknown()
  .transform((value) =>
    value === null || value === undefined ? null : getTemporal().Instant.from(String(value)),
  );

const receiptSchema = z.object({
  id: z.string(),
  version: z.number(),
  userId: z
    .string()
    .nullish()
    .transform((value) => value ?? null),
  givenAt: timeSchema,
  refundedAt: timeSchema,
  reversedAt: timeSchema,
  platform: z.enum(PurchasePlatforms).nullish(),
  productId: z.string().nullish(),
  transactionId: z.string().nullish(),
  priceMilliunits: z.coerce.number().nullish(),
  currency: z.string().nullish(),
  environment: z.enum(PurchaseEnvironments).nullish(),
  purchaseKind: z.enum(PurchaseKinds).nullish(),
  purchaseId: z.string(),
  state: z.enum(PurchaseStates).nullish(),
  recordedKey: z.string().nullish(),
});

export type Receipt = z.infer<typeof receiptSchema>;

export const isRefunded = ({ refundedAt, reversedAt }: Receipt): boolean =>
  refundedAt !== null && reversedAt === null;

/** Cannot be turned back into the receipt, which holds the store's purchase token. */
export const purchaseIdOf = (receipt: string): string => hashOpaqueTokenSync(receipt);

export const sourceOfPurchase = (purchaseId: string): string =>
  `${PURCHASE_SOURCE_PREFIX}${purchaseId}`;

/** A purchase as people read it: the store's order or transaction number, never the receipt. */
export const readablePurchaseSource = (
  platform: string | null | undefined,
  transactionId: string | null | undefined,
): string =>
  `${PURCHASE_SOURCE_PREFIX}${platform ?? "unknown"}:${transactionId ?? "no-order-number"}`;

/** Any grant source as people read it; `receiptRows` hold the purchases among the sources. */
export function readableSourcesOf(receiptRows: readonly unknown[]): (source: string) => string {
  const readable = new Map(
    receiptRows.map((row) => {
      const { purchaseId, platform, transactionId } = receiptSchema.parse(row);
      return [sourceOfPurchase(purchaseId), readablePurchaseSource(platform, transactionId)];
    }),
  );
  return (source) => readable.get(source) ?? source;
}

export const purchaseIdsIn = (sources: readonly string[]): string[] =>
  sources
    .filter((source) => source.startsWith(PURCHASE_SOURCE_PREFIX))
    .map((source) => source.slice(PURCHASE_SOURCE_PREFIX.length));

export function purchaseStateOf(row: Readonly<Record<string, unknown>>): PurchaseState {
  if (row["refundedAt"] && !row["reversedAt"]) return PurchaseStates.refunded;
  if (!row["givenAt"]) return PurchaseStates.open;
  return row["reversedAt"] ? PurchaseStates.refundReversed : PurchaseStates.redeemed;
}

const RECORDED_DIGITS = 15;
export const recordedKeyAt = (epochMs: number): string =>
  String(epochMs).padStart(RECORDED_DIGITS, "0");
export const recordedAtOf = (recordedKey: string): number =>
  Number(recordedKey.slice(0, RECORDED_DIGITS));

export const parseReceipt = (row: unknown): Receipt => receiptSchema.parse(row);

const systemOf = (ctx: ReceiptContext) => createSystemUser(ctx.db.tenantId);

export async function findReceipt(
  ctx: ReceiptContext,
  purchaseId: string,
): Promise<Receipt | undefined> {
  const row = await ctx.db.fetchOne(gameReceiptTable, { tenantId: ctx.db.tenantId, purchaseId });
  return row ? receiptSchema.parse(row) : undefined;
}

/** By the receipt's hash, else by the store's order or transaction id. */
export async function findPurchase(
  ctx: ReceiptContext,
  purchaseId: string,
  transactionId: string | undefined,
): Promise<Receipt | undefined> {
  const found = await findReceipt(ctx, purchaseId);
  if (found || !transactionId) return found;
  const row = await ctx.db.fetchOne(gameReceiptTable, {
    tenantId: ctx.db.tenantId,
    transactionId,
  });
  return row ? receiptSchema.parse(row) : undefined;
}

export async function createReceipt(
  ctx: ReceiptContext,
  data: DbRow & { readonly purchaseId: string },
  recordedAtMs: number,
): Promise<void> {
  const { purchaseId } = data;
  const created = await gameReceiptExecutor.create(
    {
      ...data,
      state: purchaseStateOf(data),
      recordedKey: `${recordedKeyAt(recordedAtMs)}-${purchaseId}`,
    },
    systemOf(ctx),
    ctx.db,
  );
  if (!created.isSuccess) throw reraiseAsKumikoError(created.error);
}

export async function updateReceipt(
  ctx: ReceiptContext,
  known: Receipt,
  changes: DbRow,
): Promise<void> {
  const { id, version } = known;
  const state = purchaseStateOf({ ...known, ...changes });
  const updated = await gameReceiptExecutor.update(
    { id, version, changes: { ...changes, state } },
    systemOf(ctx),
    ctx.db,
  );
  if (!updated.isSuccess) throw reraiseAsKumikoError(updated.error);
}

type ReceiptExecutor = Pick<ReturnType<typeof createEventStoreExecutor>, "forget" | "create">;

/**
 * Takes the player off a receipt. Forgetting and writing anew also removes him from its history,
 * while the receipt stays spent.
 */
export async function detachReceipt(
  executor: ReceiptExecutor,
  row: unknown,
  user: SessionUser,
  db: Parameters<ReceiptExecutor["create"]>[2],
): Promise<void> {
  const { id, version, userId, ...kept } = receiptSchema.parse(row);
  const forgotten = await executor.forget({ id }, user, db);
  if (!forgotten.isSuccess) throw reraiseAsKumikoError(forgotten.error);
  const data = Object.fromEntries(Object.entries(kept).filter(([, value]) => value != null));
  const created = await executor.create(data, user, db);
  if (!created.isSuccess) throw reraiseAsKumikoError(created.error);
}

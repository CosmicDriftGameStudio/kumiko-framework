import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import type { TenantDataDestroyHook } from "@cosmicdrift/kumiko-framework/engine";
import { BROADCASTS_FEATURE } from "./constants.ts";
import { type DetachableRecipient, detachRecipientRows } from "./forget-recipient.ts";
import { broadcastRecipientsTable } from "./tables.ts";

const DESTROY_CHUNK_SIZE = 500;

// Registered by tenant-lifecycle (broadcasts cannot require it), so a tenant without broadcasts must no-op.
export const broadcastTenantDestroyHook: TenantDataDestroyHook = async (ctx) => {
  // skip: broadcasts is optional for tenant-lifecycle, without it the table does not exist
  if (!ctx.registry.getFeature(BROADCASTS_FEATURE)) return { done: true };
  // A detached row carries a result, so each call finds the next chunk without a cursor.
  const rows = await selectMany<DetachableRecipient>(
    ctx.db,
    broadcastRecipientsTable,
    { tenantId: ctx.tenantId, result: null },
    { limit: DESTROY_CHUNK_SIZE, orderBy: { col: "id" } },
  );
  await detachRecipientRows(ctx.db, rows);
  return { done: rows.length < DESTROY_CHUNK_SIZE, processed: rows.length };
};

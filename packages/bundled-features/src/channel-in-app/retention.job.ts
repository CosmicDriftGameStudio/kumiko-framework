import { deleteMany, type TenantDb } from "@cosmicdrift/kumiko-framework/db";
import type { JobHandlerFn } from "@cosmicdrift/kumiko-framework/engine";
import type { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { IN_APP_RETENTION_MONTHS } from "./message-pii.ts";
import { inAppMessagesTable } from "./tables.ts";

export async function deleteExpiredInAppMessages(db: TenantDb, now: Temporal.Instant) {
  const cutoff = now.toZonedDateTimeISO("UTC").subtract({ months: IN_APP_RETENTION_MONTHS });
  await deleteMany(db, inAppMessagesTable, { createdAt: { lt: cutoff.toInstant() } });
}

export const deleteExpiredInAppMessagesJob: JobHandlerFn = (_payload, ctx) =>
  deleteExpiredInAppMessages(ctx.db, ctx.tz.now());

import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { access, defineQueryHandler, SYSTEM_ROLE } from "@cosmicdrift/kumiko-framework/engine";
import type { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import * as z from "zod";
import { deliveryAttemptsTable } from "../tables.ts";
import { toClientError } from "./log.query.ts";

const MAX_KEYS = 50;

export const attemptsByKeysQuery = defineQueryHandler({
  name: "attempts-by-keys",
  schema: z.object({ keys: z.array(z.string().min(1).max(256)).min(1).max(MAX_KEYS) }).strict(),
  access: { roles: [...access.systemAdmin, SYSTEM_ROLE] },
  description:
    "Returns the delivery attempts (channel, status, error code, time, recipient id, never an address) recorded for notify() calls made with one of the given idempotency keys, across all tenants for a SystemAdmin and in its own tenant for a job; use it to show whether a notification a feature sent under a known key arrived, or to send one only once however long ago the first was.",
  systemScope: true,
  handler: async (query, ctx) => {
    const db = query.user.roles.includes(SYSTEM_ROLE)
      ? ctx.systemDb.scopedTo(query.user.tenantId)
      : ctx.systemDb.acknowledgeCrossTenant(
          "SystemAdmin reads delivery attempts of a notification across tenants",
        );
    const rows = await selectMany<{
      id: string;
      idempotencyKey: string | null;
      notificationType: string;
      channel: string;
      recipientId: string | null;
      status: string;
      error: string | null;
      createdAt: Temporal.Instant;
    }>(
      db,
      deliveryAttemptsTable,
      { idempotencyKey: { in: query.payload.keys } },
      { orderBy: [{ col: "createdAt", direction: "asc" }] },
    );
    return {
      rows: rows
        // "*" rows only record that a duplicate key was skipped.
        .filter((row) => row.channel !== "*")
        .map((row) => ({
          id: row.id,
          key: row.idempotencyKey,
          notificationType: row.notificationType,
          channel: row.channel,
          recipientId: row.recipientId,
          status: row.status,
          error: toClientError(row.error),
          createdAt: row.createdAt,
        })),
    };
  },
});

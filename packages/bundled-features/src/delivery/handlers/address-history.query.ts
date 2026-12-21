import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { access, defineQueryHandler, hasAccess } from "@cosmicdrift/kumiko-framework/engine";
import type { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import * as z from "zod";
import { deliveryAttemptsTable, notificationAddressBlocksTable } from "../tables.ts";
import { type DeliveryLogRow, loadDisplayNames, toClientRow } from "./log.query.ts";

type BlockRow = {
  tenantId: string;
  insertedAt: Temporal.Instant;
  modifiedAt: Temporal.Instant | null;
};

export const ADDRESS_STATE = { reachable: "reachable", blocked: "blocked" } as const;

// Shown when the log holds no attempt for the address any more (deleted after the retention period).
const UNKNOWN_ADDRESS_TITLE = "\u2013";

export function createAddressHistoryQuery(roles: readonly string[]) {
  return defineQueryHandler({
    name: "address-history",
    schema: z.object({ id: z.string().min(1) }),
    access: { roles },
    description:
      "Returns the state of one mail address (reachable or blocked since when) with its shortened address from the latest attempt, for the caller's tenant or across all tenants for a SystemAdmin. Answers also when the log holds no attempt for the address any more; the attempts themselves come from the log query.",
    systemScope: true,
    handler: async (query, ctx) => {
      const isSystemAdmin = hasAccess(query.user, { roles: access.systemAdmin });
      const db = isSystemAdmin
        ? ctx.systemDb.acknowledgeCrossTenant(
            "SystemAdmin reads the state of a mail address across all tenants",
          )
        : ctx.systemDb.scopedTo(query.user.tenantId);
      const addressHash = query.payload.id;
      const tenantFilter = isSystemAdmin ? {} : { tenantId: query.user.tenantId };

      const blocks = await selectMany<BlockRow>(
        db,
        notificationAddressBlocksTable,
        { addressHash, active: true, ...tenantFilter },
        { orderBy: { col: "insertedAt", direction: "asc" } },
      );
      const [latest] = await selectMany<DeliveryLogRow>(
        db,
        deliveryAttemptsTable,
        { addressHash, recipientAddress: { ne: null }, ...tenantFilter },
        { orderBy: { col: "createdAt", direction: "desc" }, limit: 1 },
      );
      const shown =
        latest === undefined
          ? null
          : await toClientRow(latest, await loadDisplayNames(db, ctx.registry, [latest]));
      const first = blocks[0];
      return {
        id: addressHash,
        title: shown?.recipientLabel ?? UNKNOWN_ADDRESS_TITLE,
        // Under the name; without an account the address is the title and needs no second line.
        subtitle:
          shown?.recipient && shown.recipient !== shown.recipientLabel ? shown.recipient : null,
        state: first === undefined ? ADDRESS_STATE.reachable : ADDRESS_STATE.blocked,
        blockedSince: first === undefined ? null : (first.modifiedAt ?? first.insertedAt),
      };
    },
  });
}

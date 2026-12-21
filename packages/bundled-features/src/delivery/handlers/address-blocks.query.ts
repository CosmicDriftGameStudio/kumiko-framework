import type { WhereObject } from "@cosmicdrift/kumiko-framework/db";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  access,
  definePagedQueryHandler,
  hasAccess,
  MAX_LIST_LIMIT,
} from "@cosmicdrift/kumiko-framework/engine";
import type { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import * as z from "zod";
import { deliveryAttemptsTable, notificationAddressBlocksTable } from "../tables.ts";
import { loadTenantNames } from "../tenant-names.ts";
import { type DeliveryLogRow, loadDisplayNames, toClientRow } from "./log.query.ts";

type BlockRow = {
  id: string;
  tenantId: string;
  addressHash: string;
  insertedAt: Temporal.Instant;
  modifiedAt: Temporal.Instant | null;
};

// The read filters by addressHash, so every row has one.
type LatestAttemptRow = DeliveryLogRow & { readonly addressHash: string };

export function createAddressBlocksQuery(roles: readonly string[]) {
  return definePagedQueryHandler({
    name: "address-blocks",
    schema: z.object({
      cursor: z.string().optional(),
      limit: z.number().int().min(1).max(MAX_LIST_LIMIT).default(50),
      addressHash: z.string().min(1).optional(),
    }),
    access: { roles },
    description:
      "Lists the mail addresses that are blocked because mails to them came back, with the person's name or the masked address from the latest attempt, for the caller's tenant or across all tenants for a SystemAdmin.",
    systemScope: true,
    handler: async (query, ctx) => {
      const isSystemAdmin = hasAccess(query.user, { roles: access.systemAdmin });
      const db = isSystemAdmin
        ? ctx.systemDb.acknowledgeCrossTenant(
            "SystemAdmin lists blocked mail addresses across all tenants",
          )
        : ctx.systemDb.scopedTo(query.user.tenantId);
      const { cursor, limit, addressHash } = query.payload;
      const where: WhereObject = {
        active: true,
        ...(addressHash !== undefined && { addressHash }),
        ...(isSystemAdmin ? {} : { tenantId: query.user.tenantId }),
        ...(cursor !== undefined && { id: { gt: cursor } }),
      };
      const blocks = await selectMany<BlockRow>(db, notificationAddressBlocksTable, where, {
        orderBy: { col: "id", direction: "asc" },
        limit,
      });

      // One collective read for the whole page: the newest attempt per (tenant, address).
      const latest =
        blocks.length === 0
          ? []
          : await selectMany<LatestAttemptRow>(
              db,
              deliveryAttemptsTable,
              {
                addressHash: { in: blocks.map((block) => block.addressHash) },
                // Newest attempt that kept the (masked) address; a skipped attempt stores none.
                recipientAddress: { ne: null },
                tenantId: { in: [...new Set(blocks.map((block) => block.tenantId))] },
              },
              {
                distinctOn: ["tenantId", "addressHash"],
                orderBy: [
                  { col: "tenantId" },
                  { col: "addressHash" },
                  { col: "createdAt", direction: "desc" },
                ],
              },
            );
      const displayNames = await loadDisplayNames(db, ctx.registry, latest);
      const labelByKey = new Map<
        string,
        { recipient: string | null; recipientLabel: string | null }
      >();
      for (const attempt of latest) {
        const row = await toClientRow(attempt, displayNames);
        labelByKey.set(`${attempt.tenantId}|${attempt.addressHash}`, {
          recipient: row.recipient,
          recipientLabel: row.recipientLabel,
        });
      }

      const tenantNames = await loadTenantNames(
        db,
        blocks.map((block) => block.tenantId),
      );
      const lastBlock = blocks[blocks.length - 1];
      return {
        rows: blocks.map((block) => ({
          id: block.id,
          tenantId: block.tenantId,
          tenantName: tenantNames.get(block.tenantId) ?? block.tenantId,
          addressHash: block.addressHash,
          // Display only: lifting stays a SystemAdmin write, the button just is not drawn for others.
          canLift: isSystemAdmin,
          recipient: labelByKey.get(`${block.tenantId}|${block.addressHash}`)?.recipient ?? null,
          recipientLabel:
            labelByKey.get(`${block.tenantId}|${block.addressHash}`)?.recipientLabel ?? null,
          // The row changes only when the block is switched, so an active one was last set here.
          blockedAt: block.modifiedAt ?? block.insertedAt,
        })),
        nextCursor: blocks.length === limit && lastBlock ? lastBlock.id : null,
      };
    },
  });
}

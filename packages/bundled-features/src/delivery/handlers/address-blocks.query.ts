import { selectMany, type TenantDb } from "@cosmicdrift/kumiko-framework/db";
import {
  definePagedQueryHandler,
  MAX_LIST_LIMIT,
  type Registry,
} from "@cosmicdrift/kumiko-framework/engine";
import type { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import * as z from "zod";
import { readableTenants } from "../readable-tenants.ts";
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

const REASON = "SystemAdmin lists blocked mail addresses across all tenants";

const addressKey = (row: { readonly tenantId: string; readonly addressHash: string }): string =>
  `${row.tenantId}|${row.addressHash}`;

/** Whom an address belongs to, as its newest attempt knows it. One read for the whole page. */
async function loadRecipients(db: TenantDb, registry: Registry, blocks: readonly BlockRow[]) {
  const tenantIds = new Set(blocks.map((block) => block.tenantId));
  const attempts =
    blocks.length === 0
      ? []
      : await selectMany<LatestAttemptRow>(
          db,
          deliveryAttemptsTable,
          {
            addressHash: { in: blocks.map((block) => block.addressHash) },
            // Newest attempt that kept the (masked) address; a skipped attempt stores none.
            recipientAddress: { ne: null },
            tenantId: { in: [...tenantIds] },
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
  const displayNames = await loadDisplayNames(db, registry, attempts);
  const recipients = attempts.map(async (attempt) => {
    const { recipient, recipientLabel } = await toClientRow(attempt, displayNames);
    return [addressKey(attempt), { recipient, recipientLabel }] as const;
  });
  return new Map(await Promise.all(recipients));
}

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
      const { cursor, limit, addressHash } = query.payload;
      const { isSystemAdmin, db, tenantFilter } = readableTenants(query.user, ctx.systemDb, REASON);

      const blocks = await selectMany<BlockRow>(
        db,
        notificationAddressBlocksTable,
        {
          active: true,
          ...tenantFilter,
          ...(addressHash !== undefined && { addressHash }),
          ...(cursor !== undefined && { id: { gt: cursor } }),
        },
        { orderBy: { col: "id", direction: "asc" }, limit },
      );
      const recipients = await loadRecipients(db, ctx.registry, blocks);
      const tenantNames = await loadTenantNames(
        db,
        blocks.map((block) => block.tenantId),
      );
      const isLastPage = blocks.length < limit;
      return {
        rows: blocks.map((block) => ({
          id: block.id,
          tenantId: block.tenantId,
          tenantName: tenantNames.get(block.tenantId) ?? block.tenantId,
          addressHash: block.addressHash,
          // Display only: lifting stays a SystemAdmin write, the button just is not drawn for others.
          canLift: isSystemAdmin,
          ...(recipients.get(addressKey(block)) ?? { recipient: null, recipientLabel: null }),
          // The row changes only when the block is switched, so an active one was last set here.
          blockedAt: block.modifiedAt ?? block.insertedAt,
        })),
        nextCursor: isLastPage ? null : (blocks.at(-1)?.id ?? null),
      };
    },
  });
}

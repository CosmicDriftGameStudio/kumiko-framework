import {
  decodeKeysetCursor,
  encodeKeysetCursor,
  selectMany,
  type TenantDb,
  type WhereObject,
} from "@cosmicdrift/kumiko-framework/db";
import {
  access,
  type DeliveryErrorCode,
  definePagedQueryHandler,
  isDeliveryErrorCode,
  isUuid,
  MAX_LIST_LIMIT,
  type NotifyPriority,
  type Registry,
  SYSTEM_USER_ID,
} from "@cosmicdrift/kumiko-framework/engine";
import { ValidationError } from "@cosmicdrift/kumiko-framework/errors";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import * as z from "zod";
import { decryptStoredPii } from "../../shared/index.ts";
import { resolveUserDisplayNames, USER_FEATURE } from "../../user/index.ts";
import { DELIVERY_ATTEMPT_AGGREGATE_TYPE, type DeliveryStatusValue } from "../constants.ts";
import {
  type CollectedWaiting,
  loadCollectedCounts,
  loadCollectedWaiting,
} from "../log-collected.ts";
import { createNotificationLabeller } from "../notification-label.ts";
import { deliveryAttemptsTable } from "../tables.ts";

export type DeliveryLogRow = {
  id: string;
  tenantId: string;
  notificationType: string;
  channel: string;
  recipientId: string | null;
  recipientAddress: string | null;
  status: DeliveryStatusValue;
  // Legacy rows may hold free text; the handler masks those on the way out.
  error: string | null;
  priority: NotifyPriority;
  confirmed: boolean | null;
  createdAt: Temporal.Instant;
  collectedIntoAttemptId: string | null;
};

// What the log says beyond the row: how many notifications a collected mail holds, and when a
// waiting notification goes out.
export type CollectedExtras = {
  readonly counts?: ReadonlyMap<string, number>;
  readonly waiting?: ReadonlyMap<string, CollectedWaiting>;
};

// The collected mail a notification went out in, as it stands now.
export type CollectedIntoInfo = {
  readonly id: string;
  readonly status: DeliveryStatusValue;
  readonly error: DeliveryErrorCode | null;
  readonly createdAt: Temporal.Instant;
  // The mail sender's feedback on the collected mail, like `confirmed` on a normal row.
  readonly confirmed: boolean | null;
};

export async function loadCollectedInto(
  db: TenantDb,
  rows: readonly DeliveryLogRow[],
): Promise<ReadonlyMap<string, CollectedIntoInfo>> {
  const ids = [
    ...new Set(
      rows.flatMap((row) => (row.collectedIntoAttemptId ? [row.collectedIntoAttemptId] : [])),
    ),
  ];
  if (ids.length === 0) return new Map();
  const mails = await selectMany<DeliveryLogRow>(db, deliveryAttemptsTable, { id: { in: ids } });
  return new Map(
    mails.map((mail) => [
      mail.id,
      {
        id: mail.id,
        status: mail.status,
        error: toClientError(mail.error),
        createdAt: mail.createdAt,
        confirmed: mail.confirmed,
      },
    ]),
  );
}

export function toClientError(stored: string | null): DeliveryErrorCode | null {
  if (stored === null) return null;
  return isDeliveryErrorCode(stored) ? stored : "channel_error";
}

// Sort whitelist keyed by the DISPLAY field the client actually sends: the
// declarative projectionList renderer marks every listed column uniformly
// sortable and a header click sends `sort=<screen.columns[].field>`, not the
// DB column name (see projection-list-shim.ts synthesizeProjectionEntity).
// "recipient" is deliberately absent — it's PII (name or decrypted address)
// resolved in application code, so there is no column to ORDER BY in SQL for it.
// A click on such a header sends an unlisted sort value and falls back to createdAt.
const DELIVERY_LOG_SORT_COLUMNS = {
  createdAt: "createdAt",
  tenantId: "tenantId",
  type: "notificationType",
  channel: "channel",
  status: "status",
} as const;
type DeliveryLogSortField = keyof typeof DELIVERY_LOG_SORT_COLUMNS;

function isDeliveryLogSortField(value: string): value is DeliveryLogSortField {
  return value in DELIVERY_LOG_SORT_COLUMNS;
}

type DeliveryLogSortColumn = (typeof DELIVERY_LOG_SORT_COLUMNS)[DeliveryLogSortField];

// createdAt round-trips through Temporal.Instant (matches how the WHERE
// builder coerces timestamptz values — see db/query.ts prepareValue);
// every other whitelisted column is a plain text column. Keyed by the
// PHYSICAL column, not the display alias — row only has the DB field names
// (e.g. notificationType), never the alias (e.g. "type").
function encodeSortCursor(column: DeliveryLogSortColumn, row: DeliveryLogRow): string {
  const sortValue = column === "createdAt" ? row.createdAt.toString() : String(row[column]);
  return encodeKeysetCursor(sortValue, row.id);
}

type DecodedSortCursor = { sortValue: Temporal.Instant | string; lastId: string };

function decodeSortCursor(column: DeliveryLogSortColumn, cursor: string): DecodedSortCursor {
  const decoded = decodeKeysetCursor(cursor);
  if (typeof decoded.sortValue !== "string") {
    throw new ValidationError({
      fields: [{ path: "cursor", code: "invalid_type", i18nKey: "errors.validation.invalid_type" }],
    });
  }
  const sortValue =
    column === "createdAt" ? Temporal.Instant.from(decoded.sortValue) : decoded.sortValue;
  return { sortValue, lastId: decoded.id };
}

// One batched name lookup for the whole page. Only when the user feature is
// mounted: delivery does not require it, and a direct-address send has no user.
export async function loadDisplayNames(
  db: TenantDb,
  registry: Registry,
  rows: readonly DeliveryLogRow[],
): Promise<ReadonlyMap<string, string>> {
  const recipientIds = [
    ...new Set(
      rows
        .map((row) => row.recipientId)
        .filter((id): id is string => id !== null && id !== SYSTEM_USER_ID && isUuid(id)),
    ),
  ];
  if (recipientIds.length === 0 || registry.getFeature(USER_FEATURE) === undefined)
    return new Map();
  return resolveUserDisplayNames(db, recipientIds);
}

// recipientLabel: display name, else the decrypted address, else the id.
export async function toClientRow(
  row: DeliveryLogRow,
  displayNames: ReadonlyMap<string, string>,
  typeLabel: (type: string) => string = (type) => type,
  collectedInto: ReadonlyMap<string, CollectedIntoInfo> = new Map(),
  collectedExtras: CollectedExtras = {},
) {
  const address =
    row.recipientAddress !== null
      ? await decryptStoredPii(row.recipientAddress, "recipientAddress", "delivery-log")
      : null;
  const name = row.recipientId !== null ? displayNames.get(row.recipientId) : undefined;
  const tenantSchedule = collectedExtras.waiting?.get(row.tenantId);
  // Only a row that still waits for the combined email has a time to show.
  const waitingFor =
    row.status === "queued" && row.error === "collected" ? tenantSchedule : undefined;
  // A row already sent in a combined email names that email's time in the same zone.
  const zoneFor = waitingFor ?? (row.collectedIntoAttemptId === null ? undefined : tenantSchedule);
  return {
    id: row.id,
    tenantId: row.tenantId,
    recipientId: row.recipientId,
    type: row.notificationType,
    typeLabel: typeLabel(row.notificationType),
    channel: row.channel,
    recipient: address,
    recipientLabel: name ?? address ?? row.recipientId,
    status: row.status,
    error: toClientError(row.error),
    priority: row.priority,
    confirmed: row.confirmed,
    createdAt: row.createdAt,
    collectedIntoAttemptId: row.collectedIntoAttemptId,
    collectedCount: collectedExtras.counts?.get(row.id) ?? null,
    collectedNextAt: waitingFor?.nextAt ?? null,
    collectedTimeZone: zoneFor?.timeZone ?? null,
    collectedInto:
      row.collectedIntoAttemptId === null
        ? null
        : (collectedInto.get(row.collectedIntoAttemptId) ?? null),
  };
}

function parseInstantFilter(path: string, value: string): Temporal.Instant {
  try {
    return Temporal.Instant.from(value);
  } catch {
    throw new ValidationError({
      fields: [{ path, code: "invalid_type", i18nKey: "errors.validation.invalid_type" }],
    });
  }
}

type LogFilterPayload = {
  readonly addressHash?: string | undefined;
  readonly channel?: string | undefined;
  readonly recipientId?: string | undefined;
  readonly from?: string | undefined;
  readonly to?: string | undefined;
};

function logFilters(payload: LogFilterPayload, tenantId: string | undefined) {
  const { addressHash, channel, recipientId, from, to } = payload;
  const createdAtRange = {
    ...(from !== undefined && { gte: parseInstantFilter("from", from) }),
    ...(to !== undefined && { lte: parseInstantFilter("to", to) }),
  };
  const where: WhereObject = {
    ...(tenantId !== undefined && { tenantId }),
    ...(addressHash !== undefined && { addressHash }),
    ...(channel !== undefined && { channel }),
    ...(recipientId !== undefined && { recipientId }),
    ...((from !== undefined || to !== undefined) && { createdAt: createdAtRange }),
  };
  return { where, createdAtRange };
}

export const logQuery = definePagedQueryHandler({
  name: "log",
  schema: z.object({
    cursor: z.string().optional(),
    limit: z.number().int().min(1).max(MAX_LIST_LIMIT).default(50),
    sort: z.string().optional(),
    sortDirection: z.enum(["asc", "desc"]).optional(),
    addressHash: z.string().min(1).optional(),
    channel: z.string().min(1).optional(),
    recipientId: z.string().min(1).optional(),
    from: z.string().optional(),
    to: z.string().optional(),
  }),
  access: { roles: access.admin },
  liveSources: [DELIVERY_ATTEMPT_AGGREGATE_TYPE],
  description:
    "Pages through recorded delivery attempts (notification type, channel, recipient, status, error, priority) for the caller's tenant, or across all tenants for a SystemAdmin; use it to investigate whether and why a notification reached someone.",
  systemScope: true,
  handler: async (query, ctx) => {
    // SystemAdmin acknowledges the cross-tenant read (PII-bearing delivery logs across all
    // tenants incl. SYSTEM_TENANT_ID); everyone else gets a tenant-filtered db via scopedTo, and
    // the explicit `where` below still covers the SYSTEM_TENANT_ID rows that filter lets through.
    const isSystemAdmin = query.user.roles.includes("SystemAdmin");
    const db = isSystemAdmin
      ? ctx.systemDb.acknowledgeCrossTenant(
          "SystemAdmin reads delivery attempts across all tenants including SYSTEM_TENANT_ID",
        )
      : ctx.systemDb.scopedTo(query.user.tenantId);

    const requestedSort = query.payload.sort;
    const sortField: DeliveryLogSortField =
      requestedSort !== undefined && isDeliveryLogSortField(requestedSort)
        ? requestedSort
        : "createdAt";
    const sortDirection = query.payload.sortDirection ?? "desc";
    const sortColumn = DELIVERY_LOG_SORT_COLUMNS[sortField];

    // TenantAdmin/Admin stay strictly tenant-scoped; SystemAdmin sees every
    // tenant's attempts (platform waitlist confirmations live on SYSTEM_TENANT_ID).
    const { where: baseWhere, createdAtRange } = logFilters(
      query.payload,
      isSystemAdmin ? undefined : query.user.tenantId,
    );
    const limit = query.payload.limit;
    const cursor = query.payload.cursor
      ? decodeSortCursor(sortColumn, query.payload.cursor)
      : undefined;
    const beyondSortValue = sortDirection === "asc" ? "gt" : "lt";

    // Keyset page = rows still tied on the cursor's sort value (id after the
    // cursor's id), then rows strictly beyond it. Both halves are ordered the
    // same way as the overall ORDER BY, so concatenation preserves it.
    const tiedRows =
      cursor !== undefined
        ? await selectMany<DeliveryLogRow>(
            db,
            deliveryAttemptsTable,
            { ...baseWhere, [sortColumn]: cursor.sortValue, id: { gt: cursor.lastId } },
            { orderBy: [{ col: "id", direction: "asc" }], limit },
          )
        : [];
    const beyondRows =
      tiedRows.length < limit
        ? await selectMany<DeliveryLogRow>(
            db,
            deliveryAttemptsTable,
            cursor
              ? {
                  ...baseWhere,
                  // A createdAt range and the createdAt cursor bound share one key.
                  [sortColumn]: {
                    ...(sortColumn === "createdAt" && createdAtRange),
                    [beyondSortValue]: cursor.sortValue,
                  },
                }
              : baseWhere,
            {
              orderBy: [
                { col: sortColumn, direction: sortDirection },
                { col: "id", direction: "asc" },
              ],
              limit: limit - tiedRows.length,
            },
          )
        : [];
    const rows = [...tiedRows, ...beyondRows];

    const lastRow = rows[rows.length - 1];
    const nextCursor =
      rows.length === limit && lastRow ? encodeSortCursor(sortColumn, lastRow) : null;

    // recipientAddress is stored encrypted under the recipient's DEK
    // — decrypt for the admin log view; forgotten subjects show [[erased]].
    // The notificationType/recipientAddress → type/recipient rename happens
    // here, not in the client: a projectionList screen has no entity to
    // derive a field-mapping from, so the row shape the query returns is the
    // shape the declarative columns read directly.
    const displayNames = await loadDisplayNames(db, ctx.registry, rows);
    const typeLabel = createNotificationLabeller(ctx.registry, ctx.locale);
    const collectedInto = await loadCollectedInto(db, rows);
    const extras: CollectedExtras = {
      counts: await loadCollectedCounts(db, rows),
      waiting: await loadCollectedWaiting(
        {
          db,
          registry: ctx.registry,
          configResolver: ctx.services.configResolver,
          userId: query.user.id,
          now: ctx.tz.now(),
        },
        rows,
      ),
    };
    return {
      rows: await Promise.all(
        rows.map((row) => toClientRow(row, displayNames, typeLabel, collectedInto, extras)),
      ),
      nextCursor,
    };
  },
});

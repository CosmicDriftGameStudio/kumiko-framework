import {
  decodeKeysetCursor,
  encodeKeysetCursor,
  selectMany,
  type TenantDb,
  type WhereObject,
} from "@cosmicdrift/kumiko-framework/db";
import {
  access,
  DELIVERY_SKIP_REASONS,
  type DeliveryErrorCode,
  definePagedQueryHandler,
  hasAccess,
  isDeliveryErrorCode,
  isUuid,
  MAX_LIST_LIMIT,
  type NotifyPriority,
  type Registry,
  SYSTEM_USER_ID,
} from "@cosmicdrift/kumiko-framework/engine";
import { UnprocessableError, ValidationError } from "@cosmicdrift/kumiko-framework/errors";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import * as z from "zod";
import { decryptStoredPii, errorKindOf } from "../../shared/index.ts";
import { resolveUserDisplayNames, USER_FEATURE } from "../../user/index.ts";
import {
  DELIVERY_ATTEMPT_AGGREGATE_TYPE,
  type DeliveryStatusValue,
  EMAIL_CHANNEL_NAME,
} from "../constants.ts";
import {
  type CollectedWaiting,
  loadCollectedCounts,
  loadCollectedWaiting,
} from "../log-collected.ts";
import { createNotificationLabeller } from "../notification-label.ts";
import {
  loadSubjects,
  type NotificationSubjectFor,
  type SubjectRow,
  subjectKeyOf,
} from "../notification-subject.ts";
import { notificationTypeNames } from "../notification-type-aliases.ts";
import { deliveryAttemptsTable } from "../tables.ts";
import { FEEDBACK_FAILURE } from "../web/feedback-failure.ts";
import { PROOF_STATUS_FILTER_NOT_ARRIVED, type ProofNote } from "../web/proof-names.ts";
import { DeliveryErrors } from "../web/public-names.ts";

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
  onBehalfOfUserId: string | null;
  targetScreenId: string | null;
  targetEntityId: string | null;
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
        .flatMap((row) => [row.recipientId, row.onBehalfOfUserId])
        .filter((id): id is string => id !== null && id !== SYSTEM_USER_ID && isUuid(id)),
    ),
  ];
  if (recipientIds.length === 0 || registry.getFeature(USER_FEATURE) === undefined)
    return new Map();
  return resolveUserDisplayNames(db, recipientIds);
}

// A mail sent to a stand-in names the person it was meant for.
export function onBehalfNoteOf(
  row: Pick<DeliveryLogRow, "onBehalfOfUserId">,
  displayNames: ReadonlyMap<string, string>,
): ProofNote | null {
  if (row.onBehalfOfUserId === null) return null;
  const name = displayNames.get(row.onBehalfOfUserId);
  return name === undefined
    ? { key: "delivery.log.onBehalfUnknown" }
    : { key: "delivery.log.onBehalf", params: { name } };
}

// Null, not an empty list: the phone card leaves out a column without a value.
function notesOf(...notes: readonly (ProofNote | null)[]): readonly ProofNote[] | null {
  const present = notes.filter((note) => note !== null);
  return present.length === 0 ? null : present;
}

// The line "Betrifft: ..." in the notes of a row; null when the call named no page or the app knows no name.
export function subjectNoteOf(
  row: SubjectRow,
  subjects: ReadonlyMap<string, string>,
): ProofNote | null {
  const subject = subjects.get(subjectKeyOf(row));
  return subject === undefined
    ? null
    : { key: "delivery.log.subject", params: { subject }, muted: true };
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

// Exclusion, not a positive list: chat channels fail with open-ended http_NNN codes. A spam report
// is excluded because that mail did arrive.
const ARRIVED_OR_NEUTRAL_ERRORS: DeliveryErrorCode[] = [
  ...DELIVERY_SKIP_REASONS.filter(
    (reason) => reason !== "address_blocked" && reason !== "blocked_address_daily_limit",
  ),
  FEEDBACK_FAILURE.spam,
];

const logListFilterSchema = z.strictObject({
  field: z.enum(["status", "recipientId"]),
  op: z.literal("in"),
  value: z.array(z.string().min(1).max(64)).max(50),
});

type LogListFilter = z.infer<typeof logListFilterSchema>;

function listFilterValues(filters: readonly LogListFilter[], field: LogListFilter["field"]) {
  return filters.filter((entry) => entry.field === field).flatMap((entry) => entry.value);
}

// Facet choices arrive as `filters`; the status chip is single choice, "notArrived" is a group of states.
function listFilterWhere(filters: readonly LogListFilter[]): WhereObject {
  const statuses = listFilterValues(filters, "status");
  const people = listFilterValues(filters, "recipientId");
  return {
    ...(statuses.includes(PROOF_STATUS_FILTER_NOT_ARRIVED)
      ? { status: { in: ["failed", "skipped"] }, error: { notIn: ARRIVED_OR_NEUTRAL_ERRORS } }
      : statuses.length > 0 && { status: { in: statuses } }),
    ...(people.length > 0 && { recipientId: { in: people } }),
  };
}

type LogFilterPayload = {
  readonly addressHash?: string | undefined;
  readonly channel?: string | undefined;
  readonly recipientId?: string | undefined;
  readonly from?: string | undefined;
  readonly to?: string | undefined;
  readonly filters?: readonly LogListFilter[] | undefined;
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
    ...listFilterWhere(payload.filters ?? []),
  };
  return { where, createdAtRange };
}

function matchingNotificationTypes(
  registry: Registry,
  typeLabel: (type: string) => string,
  search: string | undefined,
): readonly string[] | undefined {
  const needle = search?.toLowerCase();
  if (needle === undefined || needle === "") return undefined;
  const matches: string[] = [];
  for (const type of registry.getAllNotifications().keys()) {
    if (typeLabel(type).toLowerCase().includes(needle)) {
      matches.push(...notificationTypeNames(registry, type));
    }
  }
  return matches;
}

export const MAX_SEARCHED_PEOPLE = 5000;

// Past the cap the names are not resolved: a matching kind of message still narrows the search, else the user must narrow it.
export function searchPlanFor(
  recipientCount: number,
  matchingKindCount: number,
): "by-name" | "by-kind" | "too-many" {
  if (recipientCount <= MAX_SEARCHED_PEOPLE) return "by-name";
  return matchingKindCount > 0 ? "by-kind" : "too-many";
}

// The mail proof page only exists for mails of the caller's own workspace.
export function canOpenProofOf(
  row: Pick<DeliveryLogRow, "channel" | "tenantId">,
  callerTenantId: string,
): boolean {
  return row.channel === EMAIL_CHANNEL_NAME && row.tenantId === callerTenantId;
}

// People with at least one delivery inside the filters whose name contains the search text. The
// ids come from the deliveries themselves, so old rows and former members stay findable and a
// recipient filter already set cannot be replaced by the search.
async function matchingPeople(
  db: TenantDb,
  registry: Registry,
  where: WhereObject,
  search: string | undefined,
  matchingKindCount: number,
): Promise<readonly string[] | "by-kind"> {
  const needle = search?.toLowerCase();
  if (needle === undefined || needle === "") return [];
  if (registry.getFeature(USER_FEATURE) === undefined) return [];
  const recipients = await selectMany<{ recipientId: string | null }>(
    db,
    deliveryAttemptsTable,
    where,
    {
      distinctOn: ["recipientId"],
      fields: ["recipientId"],
      orderBy: [{ col: "recipientId", direction: "asc" }],
      limit: MAX_SEARCHED_PEOPLE + 1,
    },
  );
  const plan = searchPlanFor(recipients.length, matchingKindCount);
  if (plan === "by-kind") return "by-kind";
  if (plan === "too-many") {
    throw new UnprocessableError(DeliveryErrors.tooManyRecipients, {
      i18nKey: "delivery.errors.tooManyRecipients",
    });
  }
  const recipientIds = recipients
    .map((row) => row.recipientId)
    .filter((id): id is string => id !== null && id !== SYSTEM_USER_ID && isUuid(id));
  if (recipientIds.length === 0) return [];
  const names = await resolveUserDisplayNames(db, recipientIds);
  const matching: string[] = [];
  for (const [id, name] of names) {
    if (name.toLowerCase().includes(needle)) matching.push(id);
  }
  return matching;
}

// The search matches the plain names of the kinds of message people see in the list. A name that
// matches a person wins over a kind of message; the filter has no OR. Null: nothing matches.
async function searchedWhere(
  db: TenantDb,
  registry: Registry,
  typeLabel: (type: string) => string,
  search: string | undefined,
  filterWhere: WhereObject,
): Promise<WhereObject | null> {
  const searched = matchingNotificationTypes(registry, typeLabel, search);
  const searchedPeople = await matchingPeople(
    db,
    registry,
    filterWhere,
    search,
    searched?.length ?? 0,
  );
  if (searchedPeople === "by-kind") {
    return { ...filterWhere, notificationType: { in: searched ?? [] } };
  }
  if (searched !== undefined && searched.length === 0 && searchedPeople.length === 0) return null;
  return {
    ...filterWhere,
    ...(searchedPeople.length > 0
      ? { recipientId: { in: searchedPeople } }
      : searched !== undefined && { notificationType: { in: searched } }),
  };
}

// Keyset page = rows still tied on the cursor's sort value (id after the cursor's id), then rows
// strictly beyond it. Both halves are ordered like the overall ORDER BY, so concatenation keeps it.
async function pageOfRows(
  db: TenantDb,
  baseWhere: WhereObject,
  sort: {
    readonly column: DeliveryLogSortColumn;
    readonly direction: "asc" | "desc";
    readonly limit: number;
    readonly cursorToken: string | undefined;
    readonly createdAtRange: ReturnType<typeof logFilters>["createdAtRange"];
  },
): Promise<{ rows: DeliveryLogRow[]; nextCursor: string | null }> {
  const { column: sortColumn, direction: sortDirection, limit, cursorToken, createdAtRange } = sort;
  const cursor = cursorToken ? decodeSortCursor(sortColumn, cursorToken) : undefined;
  const beyondSortValue = sortDirection === "asc" ? "gt" : "lt";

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
  return { rows, nextCursor };
}

export function createLogQuery(
  roles: readonly string[],
  notificationSubjectFor: NotificationSubjectFor | undefined,
) {
  return definePagedQueryHandler({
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
      filters: z.array(logListFilterSchema).max(4).optional(),
      search: z.string().trim().max(128).optional(),
    }),
    access: { roles },
    liveSources: [DELIVERY_ATTEMPT_AGGREGATE_TYPE],
    description:
      "Pages through recorded delivery attempts (notification type, channel, recipient, status, error, priority) for the caller's tenant, or across all tenants for a SystemAdmin; each row says whether its proof page can be opened (own workspace, email only). Use it to investigate whether and why a notification reached someone. A name search over more than 5000 recipients is refused until the period is narrowed.",
    systemScope: true,
    handler: async (query, ctx) => {
      // SystemAdmin acknowledges the cross-tenant read (PII-bearing delivery logs across all
      // tenants incl. SYSTEM_TENANT_ID); everyone else gets a tenant-filtered db via scopedTo, and
      // the explicit `where` below still covers the SYSTEM_TENANT_ID rows that filter lets through.
      const isSystemAdmin = hasAccess(query.user, { roles: access.systemAdmin });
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
      const requestedColumn = DELIVERY_LOG_SORT_COLUMNS[sortField];

      // TenantAdmin/Admin stay strictly tenant-scoped; SystemAdmin sees every
      // tenant's attempts (platform waitlist confirmations live on SYSTEM_TENANT_ID).
      const typeLabel = createNotificationLabeller(ctx.registry, ctx.locale);
      const { where: filterWhere, createdAtRange } = logFilters(
        query.payload,
        isSystemAdmin ? undefined : query.user.tenantId,
      );
      const baseWhere = await searchedWhere(
        db,
        ctx.registry,
        typeLabel,
        query.payload.search,
        filterWhere,
      );
      if (baseWhere === null) return { rows: [], nextCursor: null };
      // The keyset bound shares its key with a filter on the sort column, so that sort falls back to time.
      const sortColumn =
        requestedColumn !== "createdAt" && requestedColumn in baseWhere
          ? "createdAt"
          : requestedColumn;
      const { rows, nextCursor } = await pageOfRows(db, baseWhere, {
        column: sortColumn,
        direction: sortDirection,
        limit: query.payload.limit,
        cursorToken: query.payload.cursor,
        createdAtRange,
      });

      // recipientAddress is stored encrypted under the recipient's DEK
      // — decrypt for the admin log view; forgotten subjects show [[erased]].
      // The notificationType/recipientAddress → type/recipient rename happens
      // here, not in the client: a projectionList screen has no entity to
      // derive a field-mapping from, so the row shape the query returns is the
      // shape the declarative columns read directly.
      const displayNames = await loadDisplayNames(db, ctx.registry, rows);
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
      // Only the caller's own administration is looked up: a SystemAdmin's rows of other ones get no line.
      const subjects = await loadSubjects(
        rows,
        notificationSubjectFor,
        (tenantId) =>
          tenantId === query.user.tenantId ? ctx.systemDb.scopedTo(tenantId) : undefined,
        (error) => ctx.obs.log.warn(`delivery.log subject lookup failed: ${errorKindOf(error)}`),
      );
      return {
        rows: await Promise.all(
          rows.map(async (row) => ({
            ...(await toClientRow(row, displayNames, typeLabel, collectedInto, extras)),
            canOpenProof: canOpenProofOf(row, query.user.tenantId),
            notes: notesOf(onBehalfNoteOf(row, displayNames), subjectNoteOf(row, subjects)),
          })),
        ),
        nextCursor,
      };
    },
  });
}

// Query building and row mapping shared by every audit read handler, so the own-tenant
// and the all-tenants variants cannot drift apart. The tenant condition is the only part
// that differs per handler and is passed in.
//
// Event payloads hold PII as subject-KMS ciphertext. Event payload fields under the tenant's own key
// are decrypted for that tenant's readers; everything else is replaced by REDACTED_PII_PLACEHOLDER
// before returning (payload and metadata), since the API leak guard refuses ciphertext.

import { selectMany, type TenantDb, type WhereObject } from "@cosmicdrift/kumiko-framework/db";
import type { Registry } from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import * as z from "zod";
import { decryptStoredPii, redactPiiCiphertext } from "../../shared/index.ts";
import { eventLabelKeyOf, TECHNICAL_EVENT_TYPES } from "../event-classification.ts";
import {
  AUDIT_EVENT_ACTIONS,
  type AuditEventAction,
  INCLUDE_TECHNICAL_FILTER,
} from "../web/constants.ts";
import type { AuditPayloadFilter } from "./audit-payload-visibility.ts";

const MAX_LIMIT = 100;

// At most 18 digits keeps the id inside bigint, so an oversized cursor or id is a validation error (400), not a 500.
const CURSOR_PATTERN = /^\d{1,18}$/;

export const auditListPayloadShape = {
  cursor: z.string().regex(CURSOR_PATTERN, "cursor must be a positive integer").optional(),
  before: z.string().regex(CURSOR_PATTERN, "cursor must be a positive integer").optional(),
  search: z.string().trim().optional(),
  limit: z.number().int().min(1).max(MAX_LIMIT).default(50),
  aggregateType: z.string().optional(),
  aggregateId: z.uuid().optional(),
  eventType: z.string().optional(),
  userId: z.string().optional(),
  sort: z.enum(["createdAt", "type"]).optional(),
  sortDirection: z.enum(["asc", "desc"]).optional(),
  from: z.iso.datetime().optional(),
  to: z.iso.datetime().optional(),
} as const;

// The technical-entries facet rides on the `type` column (facets need a declared column).
export const technicalEntriesFilterSchema = z.strictObject({
  field: z.literal("type"),
  op: z.literal("in"),
  value: z.array(z.literal(INCLUDE_TECHNICAL_FILTER)).max(1),
});

const MAX_FACET_VALUES = 100;

// The person facet is a reference facet on the actor column and sends exactly this shape.
export const actorFilterSchema = z.strictObject({
  field: z.literal("createdBy"),
  op: z.literal("in"),
  value: z.array(z.uuid()).max(MAX_FACET_VALUES),
});

// The object facet is a select facet on the aggregate type column.
export const objectFilterSchema = z.strictObject({
  field: z.literal("aggregateType"),
  op: z.literal("in"),
  value: z.array(z.string().min(1)).max(MAX_FACET_VALUES),
});

export function facetValuesOf(
  filters: readonly { readonly field: string; readonly value: readonly string[] }[] | undefined,
  field: string,
): readonly string[] | undefined {
  return filters?.find((f) => f.field === field)?.value;
}

export function includesTechnicalEntries(
  filters: readonly { readonly field: string; readonly value: readonly unknown[] }[] | undefined,
): boolean {
  return (
    filters?.some((f) => f.field === "type" && f.value.includes(INCLUDE_TECHNICAL_FILTER)) ?? false
  );
}

export const auditEventIdSchema = z
  .string()
  .regex(/^[1-9]\d{0,17}$/, "id must be a positive integer");

export const AUDIT_DATE_RANGE_CHECK = {
  isValid: (v: { from?: string | undefined; to?: string | undefined }): boolean =>
    !v.from || !v.to || v.from <= v.to,
  params: {
    message: "`from` must be less than or equal to `to`",
    path: ["from"],
  },
};

function buildDateRange(
  from: string | undefined,
  to: string | undefined,
): { gte?: unknown; lte?: unknown } | null {
  if (!from && !to) return null;
  const range: { gte?: unknown; lte?: unknown } = {};
  if (from) range.gte = Temporal.Instant.from(from);
  if (to) range.lte = Temporal.Instant.from(to);
  return range;
}

export type AuditListFilters = {
  aggregateType?: string | undefined;
  aggregateId?: string | undefined;
  eventType?: string | undefined;
  search?: string | undefined;
  userId?: string | undefined;
  actorIds?: readonly string[] | undefined;
  aggregateTypes?: readonly string[] | undefined;
  from?: string | undefined;
  to?: string | undefined;
  cursor?: string | undefined;
  before?: string | undefined;
  includeTechnical?: boolean | undefined;
  hiddenAggregateTypes?: readonly string[] | undefined;
};

/** The aggregateType condition: the requested type, minus the streams hidden from the caller. */
export function aggregateTypeCondition(
  aggregateType: string | undefined,
  hidden: readonly string[] | undefined,
  facetTypes?: readonly string[] | undefined,
): unknown {
  if (hidden === undefined && facetTypes === undefined) return aggregateType;
  // The facet narrows the requested type, never widens it.
  const allowed =
    facetTypes === undefined
      ? aggregateType === undefined
        ? undefined
        : [aggregateType]
      : aggregateType === undefined
        ? facetTypes
        : facetTypes.filter((type) => type === aggregateType);
  return {
    ...(allowed !== undefined && { in: allowed }),
    ...(hidden !== undefined && { notIn: hidden }),
  };
}

/** Who acted: the single `userId` and the person facet both narrow, so both must hold. */
function actorCondition(
  userId: string | undefined,
  actorIds: readonly string[] | undefined,
): unknown {
  if (actorIds === undefined) return userId || undefined;
  return userId ? { in: actorIds.filter((id) => id === userId) } : { in: actorIds };
}

/** `tenantCondition` is a tenant id, or an operator object for reads across tenants. */
export function buildAuditWhere(
  tenantCondition: unknown,
  p: AuditListFilters,
  direction: "asc" | "desc",
): WhereObject {
  const where: WhereObject = { tenantId: tenantCondition };
  const aggregateType = aggregateTypeCondition(
    p.aggregateType || undefined,
    p.hiddenAggregateTypes,
    p.aggregateTypes,
  );
  if (aggregateType !== undefined) where["aggregateType"] = aggregateType;
  if (p.aggregateId) where["aggregateId"] = p.aggregateId;
  if (p.eventType) where["type"] = p.eventType;
  else if (p.search || !p.includeTechnical) {
    where["type"] = {
      ...(p.search && { contains: p.search }),
      ...(!p.includeTechnical && { notIn: TECHNICAL_EVENT_TYPES }),
    };
  }
  const actor = actorCondition(p.userId, p.actorIds);
  if (actor !== undefined) where["createdBy"] = actor;
  const range = buildDateRange(p.from, p.to);
  if (range) where["createdAt"] = range;
  const cursor = p.cursor ?? p.before;
  // The cursor is an event id, so it only walks pages in id order: ascending
  // pages continue past it, descending pages stop before it.
  if (cursor) where["id"] = direction === "asc" ? { gt: BigInt(cursor) } : { lt: BigInt(cursor) };
  return where;
}

type AuditEventRow = {
  id: bigint;
  tenantId: string;
  aggregateId: string;
  aggregateType: string;
  version: number;
  type: string;
  payload: Record<string, unknown>;
  metadata: Record<string, unknown>;
  createdAt: unknown;
  createdBy: string;
};

function eventActionOf(type: string): AuditEventAction | null {
  const suffix = type.slice(type.lastIndexOf(".") + 1);
  return type.includes(".") ? (AUDIT_EVENT_ACTIONS.find((a) => a === suffix) ?? null) : null;
}

// Entity events carry the entity name as aggregateType; the noun key is the
// renderer's own `<feature>:entity:<entity>:noun` convention.
export type EntityNounKeyResolver = (aggregateType: string) => string | null;

export function createEntityNounKeyResolver(registry: Registry | undefined): EntityNounKeyResolver {
  const featureByEntity = new Map<string, string>();
  for (const [featureName, feature] of registry?.features ?? []) {
    for (const entityName of Object.keys(feature.entities ?? {})) {
      featureByEntity.set(entityName, featureName);
    }
  }
  return (aggregateType) => {
    const featureName = featureByEntity.get(aggregateType);
    return featureName === undefined ? null : `${featureName}:entity:${aggregateType}:noun`;
  };
}

export function serializeAuditEvent(
  r: AuditEventRow,
  nounKeyOf: EntityNounKeyResolver,
  visiblePayload: AuditPayloadFilter,
) {
  const payload = visiblePayload(r.aggregateType, r.type, r.payload);
  return {
    id: String(r.id),
    tenantId: r.tenantId,
    aggregateId: r.aggregateId,
    aggregateType: r.aggregateType,
    version: r.version,
    type: r.type,
    eventAction: eventActionOf(r.type),
    eventLabelKey: eventLabelKeyOf(r.type),
    entityNounKey: nounKeyOf(r.aggregateType),
    payload: payload === null ? null : redactPiiCiphertext(payload),
    metadata: redactPiiCiphertext(r.metadata),
    createdAt: r.createdAt,
    createdBy: r.createdBy,
  };
}

export type AuditReader = { readonly registry: Registry; readonly tenantId: string };

async function withOwnTenantFields(
  row: AuditEventRow,
  reader: AuditReader,
): Promise<AuditEventRow> {
  if (row.tenantId !== reader.tenantId) return row;
  const stance = reader.registry.getEvent(row.type)?.piiFields;
  if (stance === undefined || stance === "none") return row;
  const payload = { ...row.payload };
  for (const [field, spec] of Object.entries(stance)) {
    const value = payload[field];
    if (spec.personal !== "tenant" || typeof value !== "string") continue;
    payload[field] = await decryptStoredPii(value, field, "audit:read");
  }
  return { ...row, payload };
}

export async function loadAuditEvent(
  db: TenantDb,
  where: WhereObject,
  nounKeyOf: EntityNounKeyResolver,
  visiblePayload: AuditPayloadFilter,
  reader: AuditReader,
) {
  const rows = await selectMany<AuditEventRow>(db, eventsTable, where, { limit: 1 });
  const row = rows[0];
  return row === undefined
    ? null
    : serializeAuditEvent(await withOwnTenantFields(row, reader), nounKeyOf, visiblePayload);
}

export async function listAuditEvents(
  db: TenantDb,
  where: WhereObject,
  p: { limit: number; sort?: "createdAt" | "type" | undefined },
  direction: "asc" | "desc",
  nounKeyOf: EntityNounKeyResolver,
  visiblePayload: AuditPayloadFilter,
  reader: AuditReader,
) {
  const rows = await selectMany<AuditEventRow>(db, eventsTable, where, {
    // The id cursor only resumes an id-ordered listing. created_at comes from the
    // transaction start and can run against insert order, so ordering by it would let
    // a page boundary skip rows; only the type sort leaves id order (and is one page).
    orderBy:
      p.sort === "type"
        ? [
            { col: "type", direction },
            { col: "id", direction },
          ]
        : [{ col: "id", direction }],
    limit: p.limit,
  });
  // Sequential: one KMS pool serves every request, and a page is at most MAX_LIMIT rows.
  const serialised: ReturnType<typeof serializeAuditEvent>[] = [];
  for (const row of rows) {
    const readable = await withOwnTenantFields(row, reader);
    serialised.push(serializeAuditEvent(readable, nounKeyOf, visiblePayload));
  }
  const last = serialised[serialised.length - 1];
  // An id cursor cannot resume a type-ordered listing, so that sort is one page.
  const nextId = serialised.length === p.limit && last && p.sort !== "type" ? last.id : null;
  return { rows: serialised, nextCursor: nextId, nextBefore: nextId };
}

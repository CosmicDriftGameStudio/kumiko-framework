import {
  type AccessRule,
  defineQueryHandler,
  type EntityDefinition,
  type FieldDefinition,
  fieldsRequiringApprovalRequest,
  type HandlerContext,
  listAllPages,
  maskWriteOnlyFields,
  normalizeAccessEntry,
  registeredEntityExecutor,
  type SessionUser,
  userCanApproveField,
  userCanReadFieldRow,
} from "@cosmicdrift/kumiko-framework/engine";
import { fieldLabelKey } from "@cosmicdrift/kumiko-renderer/headless";
import type { ListFilterOption } from "@cosmicdrift/kumiko-types/event-store-executor-types";
import type * as z from "zod";
import { visibleParentRowIds } from "../../shared/index.ts";
import { resolveUserDisplayNames, USER_FEATURE } from "../../user/index.ts";
import { FieldChangeStatus } from "../constants.ts";
import { fieldChangeRequestEntity } from "../entity.ts";
import type { fieldChangeRequestExecutor } from "../executor.ts";
import { pendingFieldChangesQuerySchema } from "../schemas.ts";
import { openRequestedValue } from "../stored-value.ts";
import { requesterIdOf } from "./decide-change.ts";

type PendingRequestRow = Record<string, unknown>;
type PendingChangesContext = Pick<HandlerContext, "db" | "registry">;

function pendingRequestFilters(
  input: z.infer<typeof pendingFieldChangesQuerySchema>,
): ListFilterOption[] {
  const filters: ListFilterOption[] = [
    { field: "status", op: "eq", value: FieldChangeStatus.Pending },
  ];
  if (input.entityType !== undefined) {
    filters.push({ field: "entityType", op: "eq", value: input.entityType });
  }
  if (typeof input.entityId === "string") {
    filters.push({ field: "entityId", op: "eq", value: input.entityId });
  }
  return filters;
}

async function visibleHostIdsByType(
  pending: readonly PendingRequestRow[],
  ctx: PendingChangesContext,
  user: SessionUser,
): Promise<Map<string, ReadonlySet<string>>> {
  const idsByType = new Map<string, string[]>();
  for (const row of pending) {
    const type = String(row["entityType"]);
    const ids = idsByType.get(type) ?? [];
    ids.push(String(row["entityId"]));
    idsByType.set(type, ids);
  }
  const visibleByType = new Map<string, ReadonlySet<string>>();
  for (const [type, ids] of idsByType) {
    visibleByType.set(type, await visibleParentRowIds(ctx.registry, type, ids, user, ctx.db));
  }
  return visibleByType;
}

function hostFeatureOf(ctx: PendingChangesContext, entityType: string): string {
  for (const feature of ctx.registry.features.values()) {
    if (feature.entities !== undefined && Object.hasOwn(feature.entities, entityType)) {
      return feature.name;
    }
  }
  return entityType;
}

// The handler is unfilteredResult, so the writeOnly mask of the entity read path never runs
// on these values; a writeOnly field leaves as set/empty marker, never as plaintext.
function maskedFieldValue(
  hostEntity: EntityDefinition,
  fieldName: string,
  value: unknown,
): unknown {
  return maskWriteOnlyFields(hostEntity, { [fieldName]: value })[fieldName];
}

// A field the caller may not read shows no value, so the list never leaks it.
function readableValue(
  user: SessionUser,
  hostEntity: EntityDefinition,
  hostRow: Record<string, unknown>,
  fieldName: string,
): unknown {
  const field = hostEntity.fields[fieldName];
  if (field === undefined) return undefined;
  const readMap = normalizeAccessEntry(field.access?.read);
  if (readMap !== undefined && !userCanReadFieldRow(user, readMap, hostRow)) return undefined;
  return maskedFieldValue(hostEntity, fieldName, hostRow[fieldName]);
}

function recordLabelOf(
  ctx: PendingChangesContext,
  user: SessionUser,
  hostEntity: EntityDefinition,
  hostRow: Record<string, unknown>,
): unknown {
  const labelField = ctx.registry.getSearchableFields(hostEntity.name)[0];
  if (labelField === undefined) return undefined;
  return readableValue(user, hostEntity, hostRow, labelField);
}

// An approver who may not read the field does not see the request; a requester who may not
// read it sees that it is open, never the value.
async function visibleRequestedValue(
  row: PendingRequestRow,
  hostEntity: EntityDefinition,
  field: FieldDefinition,
  user: SessionUser,
  hostRow: Record<string, unknown>,
  filedByCaller: boolean,
): Promise<{ readonly value: unknown } | undefined> {
  const readMap = normalizeAccessEntry(field.access?.read);
  if (readMap !== undefined && !userCanReadFieldRow(user, readMap, hostRow)) {
    return filedByCaller ? { value: undefined } : undefined;
  }
  const fieldName = String(row["fieldName"]);
  const opened = await openRequestedValue(row["requestedValue"], fieldName);
  return opened.ok ? { value: maskedFieldValue(hostEntity, fieldName, opened.value) } : undefined;
}

// A writer who would have to request the field learns that someone else's request is open, so the
// form offers no second request; the value and who filed it stay with approvers and the requester.
function otherRequesterSummary(
  row: PendingRequestRow,
  ctx: PendingChangesContext,
  entityType: string,
  entityId: string,
  fieldName: string,
) {
  return {
    id: String(row["id"]),
    version: Number(row["version"]),
    entityType,
    entityId,
    recordLabel: entityId,
    fieldName,
    fieldLabel: fieldLabelKey(hostFeatureOf(ctx, entityType), entityType, fieldName),
    currentValue: undefined,
    value: undefined,
    requestedBy: undefined,
    requestedAt: undefined,
    canApprove: false,
    filedByCaller: false,
  };
}

async function toPendingChangeSummary(
  row: PendingRequestRow,
  visibleByType: ReadonlyMap<string, ReadonlySet<string>>,
  ctx: PendingChangesContext,
  user: SessionUser,
  scopedToRecord: boolean,
) {
  const entityType = String(row["entityType"]);
  const entityId = String(row["entityId"]);
  const fieldName = String(row["fieldName"]);
  if (visibleByType.get(entityType)?.has(entityId) !== true) return undefined;
  const hostEntity = ctx.registry.getEntity(entityType);
  const field = hostEntity?.fields[fieldName];
  if (hostEntity === undefined || field === undefined) return undefined;
  const filedByCaller = requesterIdOf(row) === user.id;
  const mayApprove = userCanApproveField(user, field);
  if (!mayApprove && !filedByCaller) {
    return scopedToRecord && fieldsRequiringApprovalRequest(hostEntity, user).includes(fieldName)
      ? otherRequesterSummary(row, ctx, entityType, entityId, fieldName)
      : undefined;
  }
  const hostRow = await registeredEntityExecutor(ctx.registry, entityType)?.detail(
    { id: entityId },
    user,
    ctx.db,
  );
  if (!hostRow) return undefined;
  const requested = await visibleRequestedValue(
    row,
    hostEntity,
    field,
    user,
    hostRow,
    filedByCaller,
  );
  if (requested === undefined) return undefined;
  return {
    id: String(row["id"]),
    version: Number(row["version"]),
    entityType,
    entityId,
    recordLabel: recordLabelOf(ctx, user, hostEntity, hostRow) ?? entityId,
    fieldName,
    fieldLabel: fieldLabelKey(hostFeatureOf(ctx, entityType), entityType, fieldName),
    currentValue: readableValue(user, hostEntity, hostRow, fieldName),
    value: requested.value,
    requestedBy: requesterIdOf(row),
    requestedAt: row["modifiedAt"] ?? row["insertedAt"],
    canApprove: mayApprove && !filedByCaller,
    filedByCaller,
  };
}

// The member directory behind a user reference is admin-only, so the list carries the
// requester's display name itself; only the name, the email stays out.
async function requesterNamesOf(
  rows: readonly { readonly requestedBy: unknown }[],
  ctx: PendingChangesContext,
): Promise<ReadonlyMap<string, string>> {
  if (ctx.registry.getFeature(USER_FEATURE) === undefined) return new Map();
  const ids = new Set<string>();
  for (const row of rows) if (typeof row.requestedBy === "string") ids.add(row.requestedBy);
  return resolveUserDisplayNames(ctx.db, [...ids]);
}

export function createPendingChangesQuery(
  access: AccessRule,
  requestExecutor: typeof fieldChangeRequestExecutor,
) {
  return defineQueryHandler({
    name: "pending-changes",
    schema: pendingFieldChangesQuerySchema,
    access,
    liveEntities: [fieldChangeRequestEntity.name],
    description:
      "Lists open field change requests the caller may decide or has filed, with the requested value. With an entityId, a writer who must request a field also gets a row without value or requester for another person's open request on it. With an entityType it also returns gatedFields: the fields of that entity the caller may write but must request (a form shows them read-only with a request action). entityId null answers for a record not created yet: no rows, only gatedFields.",
    unfilteredResult: {
      reason:
        "rows are request summaries filtered per host record and approver role by the handler",
    },
    handler: async (query, ctx) => {
      const user = query.user;
      const { entityType, entityId } = query.payload;
      const hostEntity = entityType === undefined ? undefined : ctx.registry.getEntity(entityType);
      const gated =
        entityType === undefined
          ? {}
          : {
              gatedFields:
                hostEntity === undefined ? [] : fieldsRequiringApprovalRequest(hostEntity, user),
            };
      if (entityId === null) return { rows: [], ...gated };
      const filters = pendingRequestFilters(query.payload);
      const pending = await listAllPages((page) =>
        requestExecutor.list({ ...page, filters }, user, ctx.db),
      );
      const visibleByType = await visibleHostIdsByType(pending, ctx, user);
      const scopedToRecord = typeof entityId === "string";

      const rows = [];
      for (const row of pending) {
        const summary = await toPendingChangeSummary(row, visibleByType, ctx, user, scopedToRecord);
        if (summary !== undefined) rows.push(summary);
      }
      const names = await requesterNamesOf(rows, ctx);
      return {
        rows: rows.map((row) => ({
          ...row,
          requestedByName:
            typeof row.requestedBy === "string" ? names.get(row.requestedBy) : undefined,
        })),
        ...gated,
      };
    },
  });
}

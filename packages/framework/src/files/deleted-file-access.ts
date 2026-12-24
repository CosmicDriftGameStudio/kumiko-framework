import { isUuid } from "@cosmicdrift/kumiko-types/identifiers";
import { ROLES } from "../auth/roles.ts";
import type { TenantDb } from "../db/tenant-db.ts";
import { isReadRestrictedField } from "../engine/field-access.ts";
import { isFileField } from "../engine/field-helpers.ts";
import { normalizeAccessEntry, userCanReadFieldRow } from "../engine/ownership.ts";
import { isAnonymousSessionUser } from "../engine/system-user.ts";
import type { EntityDefinition, FieldDefinition } from "../engine/types/fields.ts";
import type { Registry, SessionUser } from "../engine/types/index.ts";
import { fileRefIdsInField, holdsFileRefs, isFileSubField } from "./file-field-slots.ts";
import { fileRefsTable } from "./file-ref-table.ts";
import { fileRefOfRow } from "./file-route-access.ts";
import type { FileRoutesOptions } from "./file-route-contract.ts";
import type { RecordReadCheck } from "./record-read-check.ts";
import {
  findImplicitEntityTable,
  type RecordWriteCheck,
  RecordWriteDecisions,
} from "./record-write-check.ts";

export const FILE_PURGE_ROLES: readonly string[] = [ROLES.TenantAdmin, "Admin"];

export type RestoreBlocker = "locked" | "field_full" | "not_in_a_plain_field";

export type DeletedFileRights = {
  readonly canRestore: boolean;
  readonly restoreBlockedBy: RestoreBlocker | null;
  readonly canPurge: boolean;
  readonly owner: {
    readonly entityType: string;
    readonly entityId: string;
    readonly fieldName: string | null;
  };
  readonly entry: Readonly<Record<string, unknown>>;
};

export type DeletedFileRightsContext = {
  readonly registry: Registry;
  readonly db: TenantDb;
  readonly canReadRecord: RecordReadCheck;
  readonly canWriteRecord: RecordWriteCheck;
  readonly accessGuard?: FileRoutesOptions["accessGuard"];
  /** Lets a caller that judges many files of one record read that record once. */
  readonly loadEntry?: (
    entityType: string,
    entityId: string,
    load: () => Promise<Record<string, unknown> | undefined>,
  ) => Promise<Record<string, unknown> | undefined>;
};

export async function loadDeletedFileRow(
  db: TenantDb,
  fileRefId: string,
  tenantId: SessionUser["tenantId"],
): Promise<Record<string, unknown> | undefined> {
  if (!isUuid(fileRefId)) return undefined;
  return db.fetchOne<Record<string, unknown>>(fileRefsTable, {
    id: fileRefId,
    tenantId,
    isDeleted: true,
  });
}

export function deletedFileOwnerOf(
  row: Readonly<Record<string, unknown>>,
): DeletedFileRights["owner"] | undefined {
  const { entityType, entityId, fieldName } = row;
  if (typeof entityType !== "string" || typeof entityId !== "string") return undefined;
  return { entityType, entityId, fieldName: typeof fieldName === "string" ? fieldName : null };
}

// The deleted id is gone from the record, so the record's detail output cannot answer this. A save
// may move an id between the record's file fields without moving the binding (see
// recordShowsFile), so one read rule on any of them requires reading all of them. A sub-field rule
// reads an embedded row that is no longer known, hence the empty row.
function mayReadFileFields(
  entity: EntityDefinition,
  user: SessionUser,
  entry: Readonly<Record<string, unknown>>,
): boolean {
  const fileFields = Object.values(entity.fields).filter(holdsFileRefs);
  if (!fileFields.some(isReadRestrictedField)) return true;
  return fileFields.every(
    (field) =>
      userCanReadFieldRow(user, normalizeAccessEntry(field.access?.read), entry) &&
      (field.type !== "embedded" ||
        Object.values(field.schema)
          .filter(isFileSubField)
          .every((sub) => userCanReadFieldRow(user, normalizeAccessEntry(sub.access?.read), {}))),
  );
}

function fieldBlocker(
  field: FieldDefinition | undefined,
  value: unknown,
  fileRefId: string,
): RestoreBlocker | null {
  if (!isFileField(field)) return "not_in_a_plain_field";
  const held = fileRefIdsInField(field, value);
  if (held.includes(fileRefId)) return null;
  const capacity =
    field.type === "files" || field.type === "images" ? (field.maxCount ?? Infinity) : 1;
  return held.length >= capacity ? "field_full" : null;
}

// DELETE /files/:id leaves the id in the record, possibly moved away from the bound field.
function fieldOfRemovedFile(
  entity: EntityDefinition,
  entry: Readonly<Record<string, unknown>>,
  fileRefId: string,
  boundFieldName: string | null,
): string | null {
  const holding = Object.entries(entity.fields)
    .filter(
      ([name, def]) =>
        holdsFileRefs(def) && fileRefIdsInField(def, entry[name]).includes(fileRefId),
    )
    .map(([name]) => name);
  if (boundFieldName !== null && holding.includes(boundFieldName)) return boundFieldName;
  return holding[0] ?? boundFieldName;
}

/**
 * The one decision behind listing, viewing, restoring and purging a deleted file. Undefined means
 * the caller must not learn that the file exists.
 */
export async function deletedFileRights(
  ctx: DeletedFileRightsContext,
  row: Readonly<Record<string, unknown>>,
  user: SessionUser,
): Promise<DeletedFileRights | undefined> {
  const owner = deletedFileOwnerOf(row);
  const fileRefId = row["id"];
  if (owner === undefined || typeof fileRefId !== "string") return undefined;
  if (row["isDeleted"] !== true || row["tenantId"] !== user.tenantId) return undefined;
  if (isAnonymousSessionUser(user)) return undefined;
  const { entityType, entityId } = owner;
  if (!(await ctx.canReadRecord({ entityType, entityId, user }))) return undefined;
  const entity = ctx.registry.getEntity(entityType);
  const table = findImplicitEntityTable(ctx.registry, entityType);
  if (!entity || !table) return undefined;
  const load = () => ctx.db.fetchOne<Record<string, unknown>>(table, { id: entityId });
  const entry = await (ctx.loadEntry?.(entityType, entityId, load) ?? load());
  if (!entry) return undefined;
  const fieldName = fieldOfRemovedFile(entity, entry, fileRefId, owner.fieldName);
  const field = fieldName === null ? undefined : entity.fields[fieldName];
  if (!mayReadFileFields(entity, user, entry)) return undefined;
  // An app's own guard may be stricter than the record; it can only narrow here.
  const guarded = await ctx.accessGuard?.({ fileRef: fileRefOfRow(row), user, operation: "read" });
  if (guarded === "deny") return undefined;

  const decision = await ctx.canWriteRecord({
    entityType,
    entityId,
    fieldName: fieldName ?? undefined,
    user,
  });
  let restoreBlockedBy: RestoreBlocker | null = null;
  if (decision === RecordWriteDecisions.locked) restoreBlockedBy = "locked";
  if (decision === RecordWriteDecisions.writable) {
    restoreBlockedBy = fieldBlocker(field, entry[fieldName ?? ""], fileRefId);
  }
  const canRestore = decision === RecordWriteDecisions.writable && restoreBlockedBy === null;
  const canPurge =
    user.roles.some((role) => FILE_PURGE_ROLES.includes(role)) &&
    (await ctx.accessGuard?.({ fileRef: fileRefOfRow(row), user, operation: "delete" })) !== "deny";
  if (!canPurge && !canRestore && restoreBlockedBy === null) return undefined;
  const effectiveOwner = { entityType, entityId, fieldName };
  return { canRestore, restoreBlockedBy, canPurge, owner: effectiveOwner, entry };
}

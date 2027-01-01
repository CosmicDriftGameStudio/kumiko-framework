// Server-side eagerload for reference fields.
//
// After `executor.list`/`detail` we scan the returned rows for reference
// values, collect the UUIDs per reference (deduped), run one
// WHERE id IN (...) lookup per referenced entity, and attach the resolved rows
// as `_refs.<fieldName>` (single) or `_refs.<fieldName>: Row[]` (multiple).
//
// Access scope: `_refs` only returns what the viewer could read on the target
// entity itself (tenant, access.read, parentRef gate, field-level read). An
// unreadable ref is absent exactly like a missing one, so there is no
// existence oracle; the renderer falls back to the UUID. The target detail
// handler's handler-level `access` is not evaluated (same as reference
// search/sort).
//
// No explicit limit on the lookup SELECT: it asks for exactly the UUIDs present
// in the main rows, so it is O(n) per page.
//
// Custom handlers must pass the viewer explicitly so the parentRef gate is
// never skipped silently.

import type { EntityDefinition, FieldDefinition } from "@cosmicdrift/kumiko-types/fields";
import { requestContext } from "../api/request-context.ts";
import {
  collectPiiSubjectFields,
  configuredPiiSubjectKms,
  decryptPiiFieldValues,
} from "../crypto/index.ts";
import { readEachSubjectKeyOnce } from "../crypto/pii-field-encryption.ts";
import { coerceRow, selectMany } from "../db/query.ts";
import { filterReadFields } from "../engine/field-access.ts";
import { shiftParams, tableNameOf } from "../engine/ownership.ts";
import { parseRefTargetEntityName } from "../engine/parse-ref-target.ts";
import { isUuid, SYSTEM_TENANT_ID } from "../engine/types/identifiers.ts";
import type { ReferenceFieldDef, SessionUser } from "../engine/types/index.ts";

import { scrubLogValue } from "../logging/scrub.ts";
import { createFallbackLogger } from "../logging/utils.ts";
import { rehydrateCompoundTypes } from "./compound-types.ts";
import {
  collectEncryptedFieldNames,
  decryptEntityFieldValues,
  resolveEntityFieldEncryption,
} from "./entity-field-encryption.ts";
import type { ParentVisibilityOption } from "./parent-ref-clause.ts";
import { toPostgresArrayLiteral } from "./queries/postgres-array-literal.ts";
import { executeRawQueryRead } from "./queries/raw-sql.ts";
import { resolveReadOwnership } from "./read-ownership.ts";
import { buildEntityTable, physicalColumnName } from "./table-builder.ts";
import { extractTableInfo } from "./table-info.ts";
import type { TenantDb } from "./tenant-db.ts";
import { tenantDbRunnerForTable } from "./tenant-db-runner.ts";

const log = createFallbackLogger("eagerload");

// Minimal registry lookup contract: one EntityDefinition per entity name.
// We do not import the full registry type because that would create a
// circular import between db/ and engine/. The caller (entity-handlers.ts)
// has ctx.registry and passes a closure here.
export type EagerLoadEntityResolver = (entityName: string) => EntityDefinition | undefined;

// Central typed row shape with _refs. `_refs` is server-side eagerload output:
// each reference field contains the resolved row (single) or an array of
// resolved rows (multiple). A reference column with value=null has
// _refs[fieldName]=undefined.
//
// Renderer/cell code reads `row._refs?.[fieldName]` instead of using an
// inline cast; server code adds `_refs` through enrichWithReferences. The
// type is structural, so apps that set their own refs (custom handlers)
// should reuse it.
export type EagerloadedRow<T extends Record<string, unknown> = Record<string, unknown>> = T & {
  readonly _refs?: Readonly<
    Record<string, Record<string, unknown> | ReadonlyArray<Record<string, unknown>> | undefined>
  >;
};

type ReferenceFieldEntry = {
  readonly fieldName: string;
  readonly refEntityName: string;
  readonly multiple: boolean;
  readonly labelField?: string | undefined;
};

function isReferenceField(field: FieldDefinition): field is ReferenceFieldDef {
  return field.type === "reference";
}

export function collectReferenceFields(entity: EntityDefinition): readonly ReferenceFieldEntry[] {
  return Object.entries(entity.fields).flatMap(([fieldName, fieldDef]) => {
    if (!isReferenceField(fieldDef)) return [];
    const refEntityName = parseRefTargetEntityName(fieldDef.entity);
    const { labelField } = fieldDef;
    return [{ fieldName, refEntityName, multiple: fieldDef.multiple === true, labelField }];
  });
}

export type EagerLoadViewer = {
  readonly user: SessionUser;
  readonly parentVisibility: ParentVisibilityOption;
  // The table a referenced entity is read from; absent means the one its fields derive.
  readonly resolveTable?: (entityName: string) => ReturnType<typeof buildEntityTable>;
};

// The rows among `ids` the viewer may read. The access clause is part of the SELECT for a
// restricted target, so unreadable rows are never loaded. Raw SQL because ownership/parentRef
// clauses are SQL fragments; the table is unaliased since where-rules qualify columns with the
// table name.
async function selectReadableRows(
  refEntity: EntityDefinition,
  refTable: ReturnType<typeof buildEntityTable>,
  ids: readonly string[],
  db: TenantDb,
  viewer: EagerLoadViewer,
): Promise<ReadonlyArray<Record<string, unknown>>> {
  const refTableName = tableNameOf(refTable);
  const access = resolveReadOwnership(
    { entity: refEntity, table: refTable },
    refTableName,
    viewer.user,
    db,
    viewer.parentVisibility,
    { includeDeleted: false, narrowTypes: undefined },
  );
  if (access.kind === "empty") return [];
  if (access.kind === "pass") {
    return selectMany<Record<string, unknown>>(db, refTable, { id: ids });
  }
  // No read path exists for non-uuid ids, so nothing can be access-checked.
  if (refEntity.idType !== undefined && refEntity.idType !== "uuid") return [];

  const params: unknown[] = [toPostgresArrayLiteral(ids)];
  let tenantClause = "";
  if (refTable["tenantId"] !== undefined && db.mode === "tenant") {
    params.push(db.tenantId, SYSTEM_TENANT_ID);
    tenantClause = ` AND "${physicalColumnName(refTable, "tenantId")}" IN ($2, $3)`;
  }
  const shifted = shiftParams({ sqlText: access.sqlText, params: access.params }, params.length);
  params.push(...shifted.params);
  const rows = await executeRawQueryRead<Record<string, unknown>>(
    tenantDbRunnerForTable(db, refTable),
    `SELECT * FROM "${refTableName}" WHERE "id" = ANY($1::uuid[])${tenantClause} AND ${shifted.sqlText}`,
    params,
  );
  // The raw SELECT * rows carry driver column names; coerce like selectMany so field-level
  // read rules and PII decryption see the camelCase entity row.
  const info = extractTableInfo(refTable);
  return rows.map((row) => coerceRow(row, info));
}

// What of a referenced row a reference carries: all the viewer may read, unless its entity
// narrows that to `fieldsShownInRefs`.
function shownInRef(
  row: Record<string, unknown>,
  refEntity: EntityDefinition,
  labelField: string | undefined,
): Record<string, unknown> {
  const shown = refEntity.fieldsShownInRefs;
  if (shown === undefined) return row;
  const kept = new Set(["id", ...shown, labelField]);
  return Object.fromEntries(Object.entries(row).filter(([key]) => kept.has(key)));
}

// Per-row, not Promise.all: a single legacy/backfilled row without a valid
// envelope (decryptEntityFieldValues throws hard on malformed ciphertext)
// must not 500 the whole list request — the main rows the caller asked for
// are unrelated to this one broken reference. Drop just that row from the
// map; the renderer falls back to the raw UUID.
//
// Compound fields are folded before decrypt and filterReadFields, in the
// executor's read order: the field-level read check knows `price`, not the
// `priceCurrency` column, which would otherwise pass as a base column.
//
// Decrypt mirrors the executor's decryptForRead: PII is the
// outer layer, peel it before the envelope-encrypted fields, or the envelope
// cipher chokes on a still-PII-wrapped string.
async function buildRefLookupMap(
  rawRefRows: ReadonlyArray<Record<string, unknown>>,
  refEntity: EntityDefinition,
  rf: ReferenceFieldEntry,
  viewer: EagerLoadViewer,
): Promise<Map<string, Record<string, unknown>>> {
  const piiFields = collectPiiSubjectFields(refEntity);
  const encryptedFields = collectEncryptedFieldNames(refEntity);
  const kms = configuredPiiSubjectKms();
  const subjectKeys = kms && readEachSubjectKeyOnce(kms);
  const map = new Map<string, Record<string, unknown>>();
  for (const r of rawRefRows) {
    let row: Record<string, unknown>;
    try {
      row = rehydrateCompoundTypes(r, refEntity);
      if (piiFields.length > 0 && subjectKeys) {
        row = await decryptPiiFieldValues(row, piiFields, subjectKeys, {
          requestId: requestContext.get()?.requestId ?? "eagerload",
        });
      }
      if (encryptedFields.size > 0) {
        row = await decryptEntityFieldValues(row, encryptedFields, resolveEntityFieldEncryption());
      }
    } catch (e) {
      log.warn("failed to read referenced row", {
        entity: rf.refEntityName,
        id: String(r["id"]),
        err: scrubLogValue(e),
      });
      continue;
    }
    const id = row["id"];
    if (typeof id !== "string") continue;
    const readable = filterReadFields(refEntity, row, viewer.user);
    map.set(id, shownInRef(readable, refEntity, rf.labelField));
  }
  return map;
}

async function loadRefLookup(
  rf: ReferenceFieldEntry,
  ids: ReadonlySet<string>,
  source: {
    readonly resolveEntity: EagerLoadEntityResolver;
    readonly db: TenantDb;
    readonly viewer: EagerLoadViewer;
  },
): Promise<Map<string, Record<string, unknown>>> {
  const { resolveEntity, db, viewer } = source;
  const { refEntityName } = rf;
  if (ids.size === 0) return new Map();
  const refEntity = resolveEntity(refEntityName);
  // Authoring error or race condition (the entity was renamed without a
  // registry reload). The boot validator normally catches this;
  // as a runtime safeguard, an empty map makes the renderer fall back
  // to the UUID instead of crashing.
  if (refEntity === undefined) return new Map();
  const refTable =
    viewer.resolveTable?.(refEntityName) ?? buildEntityTable({ ...refEntity, name: refEntityName });
  const usesUuidIds = refEntity.idType === undefined || refEntity.idType === "uuid";
  // A malformed ref value must not 500 the whole list via the uuid cast.
  const idArray = usesUuidIds ? [...ids].filter(isUuid) : [...ids];
  if (idArray.length === 0) return new Map();
  const readableRows = await selectReadableRows(refEntity, refTable, idArray, db, viewer);
  return buildRefLookupMap(readableRows, refEntity, rf, viewer);
}

function refValuesOf(row: Record<string, unknown>, rf: ReferenceFieldEntry): readonly unknown[] {
  const value = row[rf.fieldName];
  if (!rf.multiple) return [value];
  return Array.isArray(value) ? value : [];
}

function collectRefIds(
  rows: ReadonlyArray<Record<string, unknown>>,
  rf: ReferenceFieldEntry,
): Set<string> {
  const ids = new Set<string>();
  for (const row of rows) {
    for (const item of refValuesOf(row, rf)) {
      if (typeof item === "string" && item.length > 0) ids.add(item);
    }
  }
  return ids;
}

function resolvedRefOf(
  row: Record<string, unknown>,
  rf: ReferenceFieldEntry,
  rowsById: ReadonlyMap<string, Record<string, unknown>>,
) {
  const resolved = refValuesOf(row, rf)
    .map((id) => (typeof id === "string" ? rowsById.get(id) : undefined))
    .filter((r) => r !== undefined);
  return rf.multiple ? resolved : resolved[0];
}

/** Eagerloads a list of rows without mutating them; returns shallow copies
 *  with an added `_refs` property. */
export async function enrichWithReferences(
  rows: ReadonlyArray<Record<string, unknown>>,
  entity: EntityDefinition,
  resolveEntity: EagerLoadEntityResolver,
  db: TenantDb,
  viewer: EagerLoadViewer,
): Promise<Array<Record<string, unknown>>> {
  const refFields = collectReferenceFields(entity);
  if (refFields.length === 0 || rows.length === 0) {
    return rows.map((r) => ({ ...r }));
  }

  const source = { resolveEntity, db, viewer };
  // A reference the viewer may not read on a row is neither loaded nor answered for that row.
  // Every reference field is put on the row first, so that only a read rule takes one away.
  const unset = Object.fromEntries(refFields.map((rf) => [rf.fieldName, null]));
  const sources = rows.map((row) => filterReadFields(entity, { ...unset, ...row }, viewer.user));
  const lookups = await Promise.all(
    refFields.map(async (rf) => ({
      rf,
      rowsById: await loadRefLookup(rf, collectRefIds(sources, rf), source),
    })),
  );

  return rows.map((row, index) => ({
    ...row,
    _refs: Object.fromEntries(
      lookups
        .filter(({ rf }) => rf.fieldName in (sources[index] ?? {}))
        .map(({ rf, rowsById }) => [rf.fieldName, resolvedRefOf(row, rf, rowsById)]),
    ),
  }));
}

/** Single-row variant for detail calls. */
export async function enrichRowWithReferences(
  row: Record<string, unknown>,
  entity: EntityDefinition,
  resolveEntity: EagerLoadEntityResolver,
  db: TenantDb,
  viewer: EagerLoadViewer,
): Promise<Record<string, unknown>> {
  const enriched = await enrichWithReferences([row], entity, resolveEntity, db, viewer);
  return enriched[0] ?? { ...row, _refs: {} };
}

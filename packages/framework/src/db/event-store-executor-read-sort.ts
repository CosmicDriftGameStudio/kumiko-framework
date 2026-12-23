import type { EntityDefinition, SortNulls } from "@cosmicdrift/kumiko-types/fields";
import {
  buildOwnershipClause,
  normalizeAccessEntry,
  type OwnershipClause,
  shiftParams,
} from "../engine/ownership.ts";
import { declaredSortNulls, nullsSortFirst } from "../engine/screen-helpers.ts";
import { SYSTEM_TENANT_ID } from "../engine/types/identifiers.ts";
import type { SessionUser } from "../engine/types/index.ts";

import { isListSortAllowed, isSensitiveLabelField } from "./entity-field-encryption.ts";
import type { EventStoreExecutor } from "./event-store-executor.ts";
import type { Table } from "./event-store-executor-context.ts";
import type { ListWhere } from "./event-store-executor-read-filter.ts";
import {
  isSoftDeletedTargetHidden,
  referenceTargetOwnership,
} from "./event-store-executor-read-search-target.ts";
import { referenceTargetTable } from "./parent-ownership.ts";
import type { ParentVisibilityOption } from "./parent-ref-clause.ts";
import { quoteIdent } from "./sql-identifier.ts";
import { physicalColumnName } from "./table-builder.ts";
import { schemaTableName } from "./table-introspection.ts";
import type { TenantDb } from "./tenant-db.ts";

// Projected alongside the row when a reference sort is active, so the keyset
// cursor carries the label that was ordered by instead of the FK's UUID.
const SORT_LABEL_ALIAS = "__kumiko_sort_label";

// ICU root collation: case-insensitive first pass, umlauts next to their base letter. Postgres'
// default "C" collation (CNPG) orders by bytes, so "WZ-IT" would precede "alloq".
// ponytail: an index on a text column is built under the column's default collation, so this
// ORDER BY no longer rides it (sorts the filtered set); fix with a matching `COLLATE` index.
export const TEXT_SORT_COLLATION = `COLLATE "und-x-icu"`;

// Where-rules qualify with the table name they get; the target may be the outer entity itself.
const TARGET_ALIAS = "t";

type ListPayload = Parameters<EventStoreExecutor["list"]>[0];
type ReferenceSortOption = NonNullable<Parameters<EventStoreExecutor["list"]>[3]>["referenceSort"];

export type ListSort =
  | { readonly kind: "unsorted" }
  | {
      readonly kind: "column";
      readonly field: string;
      readonly textOrder: boolean;
      readonly descending: boolean;
      readonly nulls: SortNulls | undefined;
    }
  | {
      readonly kind: "expression";
      readonly field: string;
      readonly descending: boolean;
      readonly nulls: SortNulls | undefined;
      readonly sql: (params: unknown[]) => string;
    };

export type SortedListSort = Exclude<ListSort, { readonly kind: "unsorted" }>;

export function sortsNullsFirst(sort: SortedListSort): boolean {
  return nullsSortFirst(sort.descending, sort.nulls);
}

function nullsClause(sort: SortedListSort): string {
  if (sort.nulls === undefined) return "";
  return sort.nulls === "first" ? " NULLS FIRST" : " NULLS LAST";
}

// Resolve a `sortable: true` reference field's label inline for
// ORDER BY. A correlated scalar subquery, not a join: the result set keeps one
// row per entity row, the read model stays untouched, and the lookup rides the
// target's primary key. Tenant-scoped exactly like the search path — a foreign
// tenant's label must never influence this tenant's ordering.
// undefined means "cannot order by this label", which drops the sort to plain
// id order; falling back to the UUID column would look deliberate to the user
// while being arbitrary, which is worse than no sorting.
export function buildReferenceSortExpr(
  outerColumnSql: string,
  descriptor: { readonly targetEntityName: string; readonly labelField: string },
  resolveEntity: (entityName: string) => EntityDefinition | undefined,
  db: TenantDb,
  user: SessionUser,
  resolveTable: ((entityName: string) => Table) | undefined,
  parentVisibility: ParentVisibilityOption | undefined,
): ((params: unknown[]) => string) | undefined {
  const targetEntity = resolveEntity(descriptor.targetEntityName);
  if (targetEntity === undefined) {
    // skip: unknown target entity — registry inconsistency the boot-validator
    // should have caught; drop the sort rather than 500 the request
    return undefined;
  }
  if (targetEntity.fields[descriptor.labelField] === undefined) {
    // skip: labelField isn't a real (declared) column on the target entity
    return undefined;
  }
  if (isSensitiveLabelField(targetEntity, descriptor.labelField)) {
    // skip: encrypted/PII labelField — ciphertext orders by its bytes, which is
    // arbitrary to the reader and would also rank rows by their stored secret
    return undefined;
  }

  const targetTable =
    resolveTable?.(descriptor.targetEntityName) ??
    referenceTargetTable(descriptor.targetEntityName, targetEntity);
  // The order of labels the viewer may not read would leak them bit by bit, same as the search path.
  const labelAccess = buildOwnershipClause(
    user,
    normalizeAccessEntry(targetEntity.fields[descriptor.labelField]?.access?.read),
    targetTable,
    1,
    TARGET_ALIAS,
  );
  if (labelAccess.kind !== "pass") return undefined;
  const targetTableName = String(schemaTableName(targetTable));
  const ownership = referenceTargetOwnership(
    targetEntity,
    targetTable,
    TARGET_ALIAS,
    user,
    db,
    parentVisibility,
  );
  if (ownership.kind === "empty") return undefined;
  const labelCol = physicalColumnName(targetTable, descriptor.labelField);
  const labelCollation =
    targetEntity.fields[descriptor.labelField]?.type === "text" ? ` ${TEXT_SORT_COLLATION}` : "";
  const tenantScoped = targetTable["tenantId"] !== undefined && db.mode === "tenant";
  const tenantCol = tenantScoped ? physicalColumnName(targetTable, "tenantId") : "";
  const tenantId = db.mode === "tenant" ? db.tenantId : undefined;
  const deletedClause = isSoftDeletedTargetHidden(targetEntity, targetTable)
    ? ` AND t.${quoteIdent(physicalColumnName(targetTable, "isDeleted"))} = FALSE`
    : "";

  // No ::text cast (unlike the ILIKE search path): a non-text label must keep
  // its native collation/numeric order, and the keyset param infers its type
  // from the comparison anyway.
  return (params: unknown[]): string => {
    let tenantClause = "";
    if (tenantScoped) {
      params.push(tenantId, SYSTEM_TENANT_ID);
      tenantClause = ` AND t.${quoteIdent(tenantCol)} IN ($${params.length - 1}, $${params.length})`;
    }
    let ownershipClause = "";
    if (ownership.kind === "sql") {
      const shifted = shiftParams(
        { sqlText: ownership.sqlText, params: ownership.params },
        params.length,
      );
      for (const p of shifted.params) params.push(p);
      ownershipClause = ` AND ${shifted.sqlText}`;
    }
    return (
      `(SELECT t.${quoteIdent(labelCol)}${labelCollation} FROM ${quoteIdent(targetTableName)} t ` +
      `WHERE t."id" = ${outerColumnSql}${tenantClause}${ownershipClause}${deletedClause})`
    );
  };
}

// An incremental reader pages "everything since X" and must not lose a row between pages: order
// by the very value changedSince filters on, ties by id. The text form is fixed-width UTC with
// microseconds so the keyset cursor compares exactly what Postgres stored.
function changedAtSort(colSql: (field: string) => string): ListSort {
  const changedAt = `COALESCE(${colSql("modifiedAt")}, ${colSql("insertedAt")})`;
  return {
    kind: "expression",
    field: "modifiedAt",
    descending: false,
    nulls: undefined,
    sql: () => `to_char(${changedAt} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
  };
}

// A column sort must not 400 (the renderer sends one per header click), and the order of
// ciphertext carries no meaning for the user while leaking the order of the plaintext.
function sortableColumnOf(request: {
  readonly payload: Pick<ListPayload, "sort">;
  readonly table: Table;
  readonly entity: EntityDefinition;
  readonly fieldReadClause: (field: string) => OwnershipClause;
}): string | undefined {
  const sort = request.payload.sort;
  return sort &&
    Object.hasOwn(request.table, sort) &&
    request.fieldReadClause(sort).kind === "pass" &&
    isListSortAllowed(request.entity, sort)
    ? sort
    : undefined;
}

export function resolveListSort(request: {
  readonly payload: Pick<ListPayload, "sort" | "sortDirection" | "changedSince">;
  readonly table: Table;
  readonly entity: EntityDefinition;
  readonly tableName: string;
  readonly colSql: (field: string) => string;
  readonly fieldReadClause: (field: string) => OwnershipClause;
  readonly referenceSort: ReferenceSortOption;
  readonly derivedSortExpr?: (field: string) => ((params: unknown[]) => string) | undefined;
  readonly db: TenantDb;
  readonly user: SessionUser;
  readonly parentVisibility: ParentVisibilityOption | undefined;
}): ListSort {
  const { payload, entity, referenceSort } = request;
  if (payload.changedSince !== undefined && !payload.sort) return changedAtSort(request.colSql);
  const derivedSql = payload.sort ? request.derivedSortExpr?.(payload.sort) : undefined;
  if (derivedSql !== undefined && payload.sort) {
    return {
      kind: "expression",
      field: payload.sort,
      descending: payload.sortDirection === "desc",
      nulls: undefined,
      sql: derivedSql,
    };
  }
  const field = sortableColumnOf(request);
  if (field === undefined) return { kind: "unsorted" };
  const descending = payload.sortDirection === "desc";
  const nulls = declaredSortNulls(entity.fields[field]);
  if (entity.fields[field]?.type !== "reference") {
    return {
      kind: "column",
      field,
      textOrder: entity.fields[field]?.type === "text",
      descending,
      nulls,
    };
  }

  // A reference column stores a UUID, so it is never sorted by
  // directly: either the field opted into `sortable` and we order by the
  // target row's label, or the sort is dropped to plain id order.
  const descriptor = referenceSort?.fields.find((f) => f.fieldName === field);
  const sql =
    referenceSort && descriptor
      ? buildReferenceSortExpr(
          `${quoteIdent(request.tableName)}.${request.colSql(field)}`,
          descriptor,
          referenceSort.resolveEntity,
          request.db,
          request.user,
          referenceSort.resolveTable,
          request.parentVisibility,
        )
      : undefined;
  return sql === undefined
    ? { kind: "unsorted" }
    : { kind: "expression", field, descending, nulls, sql };
}

export function renderSortSql(sort: SortedListSort, where: ListWhere): string {
  if (sort.kind === "expression") return sort.sql(where.params);
  const column = where.colSql(sort.field);
  return sort.textOrder ? `${column} ${TEXT_SORT_COLLATION}` : column;
}

export function renderListOrderBy(
  sort: ListSort,
  where: ListWhere,
): { readonly orderByClause: string; readonly sortLabelProjection: string } {
  const idAscending = `${where.colSql("id")} ASC`;
  if (sort.kind === "unsorted") {
    return { orderByClause: ` ORDER BY ${idAscending}`, sortLabelProjection: "" };
  }
  const sortSql = renderSortSql(sort, where);
  const direction = `${sort.descending ? "DESC" : "ASC"}${nullsClause(sort)}`;
  if (sort.kind === "column") {
    return {
      orderByClause: ` ORDER BY ${sortSql} ${direction}, ${idAscending}`,
      sortLabelProjection: "",
    };
  }
  // The projected alias is ordered by directly, so Postgres evaluates
  // the correlated subquery once per row instead of once for ORDER BY and
  // once for the SELECT list. Projecting it also lets the keyset cursor carry
  // the value that was ordered by rather than the FK column's UUID.
  return {
    orderByClause: ` ORDER BY ${quoteIdent(SORT_LABEL_ALIAS)} ${direction}, ${idAscending}`,
    sortLabelProjection: `, ${sortSql} AS ${quoteIdent(SORT_LABEL_ALIAS)}`,
  };
}

// The label alias is a query artifact, not a column of this entity, so it is
// stripped before coercion; the last row's label feeds the keyset cursor.
export function takeLastSortLabel(
  rawRows: readonly Record<string, unknown>[],
  sort: ListSort,
): unknown {
  const lastSortLabel = rawRows[rawRows.length - 1]?.[SORT_LABEL_ALIAS];
  if (sort.kind === "expression") {
    for (const row of rawRows) delete row[SORT_LABEL_ALIAS];
  }
  return lastSortLabel;
}

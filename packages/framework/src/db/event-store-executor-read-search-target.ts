import type { EntityDefinition } from "@cosmicdrift/kumiko-types/fields";
import { type OwnershipClause, shiftParams } from "../engine/ownership.ts";
import { type EntityId, SYSTEM_TENANT_ID, type TenantId } from "../engine/types/identifiers.ts";
import type { SessionUser } from "../engine/types/index.ts";
import type { SearchAdapter } from "../search/types.ts";
import type { EventStoreExecutor } from "./event-store-executor.ts";
import type { Table } from "./event-store-executor-context.ts";
import { referenceTargetTable } from "./parent-ownership.ts";
import type { ParentVisibilityOption } from "./parent-ref-clause.ts";
import { executeRawQueryRead } from "./queries/raw-sql.ts";
import { resolveReadOwnership } from "./read-ownership.ts";
import { quoteIdent } from "./sql-identifier.ts";
import { physicalColumnName } from "./table-builder.ts";
import { schemaTableName } from "./table-introspection.ts";
import type { TenantDb } from "./tenant-db.ts";
import { tenantDbRunnerForTable } from "./tenant-db-runner.ts";

// The hit ids become an `id IN (...)` filter beneath the SQL cursor/filters/sort, so the
// adapter must return the whole candidate set, not a page; matches Meilisearch's default
// maxTotalHits, which caps a response at exactly this many hits however high a larger limit is
// asked. A response that reaches the cap is therefore flagged `searchTruncated` rather than
// treated as complete (a cap of N+1 could never be observed).
export const MAX_SEARCH_CANDIDATE_IDS = 1000;

export type ReferenceSearchOption = NonNullable<
  Parameters<EventStoreExecutor["list"]>[3]
>["referenceSearch"];

export type ListSearchRequest = {
  readonly searchTerm: string;
  readonly searchAdapter: SearchAdapter | undefined;
  readonly entityName: string;
  readonly table: Table;
  readonly referenceSearch: ReferenceSearchOption;
  readonly parentVisibility: ParentVisibilityOption | undefined;
  readonly fieldReadClause: (field: string) => OwnershipClause;
  readonly streamTenantFor: (user: SessionUser) => TenantId;
  readonly user: SessionUser;
  readonly db: TenantDb;
};

export type WiredSearchRequest = ListSearchRequest & { readonly searchAdapter: SearchAdapter };

export type ReferenceMatch = { readonly ownColumn: string; readonly ids: readonly EntityId[] };

export type SearchTarget = {
  readonly entity: EntityDefinition;
  readonly table: Table;
  readonly tableName: string;
};

export function searchTargetOf(
  entityName: string,
  entity: EntityDefinition,
  referenceSearch: ReferenceSearchOption,
): SearchTarget {
  const table =
    referenceSearch?.resolveTable?.(entityName) ?? referenceTargetTable(entityName, entity);
  return { entity, table, tableName: String(schemaTableName(table)) };
}

export function searchIndexTenantOf(entity: EntityDefinition, user: SessionUser): TenantId {
  return entity.systemStream ? SYSTEM_TENANT_ID : user.tenantId;
}

// The target of a reference is gated like a direct read of it (access rule, parent-ref and
// readGate): a label of a row the viewer cannot open must not be findable by searching or
// readable by ordering.
export function referenceTargetOwnership(
  targetEntity: EntityDefinition,
  targetTable: Table,
  targetTableName: string,
  user: SessionUser,
  db: TenantDb,
  parentVisibility: ParentVisibilityOption | undefined,
): OwnershipClause {
  return resolveReadOwnership(
    { entity: targetEntity, table: targetTable },
    targetTableName,
    user,
    db,
    parentVisibility,
    { includeDeleted: false, narrowTypes: undefined },
  );
}

export function searchTargetOwnership(
  { entity, table, tableName }: SearchTarget,
  { user, db, parentVisibility }: ListSearchRequest,
): OwnershipClause {
  return referenceTargetOwnership(entity, table, tableName, user, db, parentVisibility);
}

// Matches the main list's own default: soft-deleted rows are invisible, so a
// deleted target must neither match a search nor influence an ordering.
export function isSoftDeletedTargetHidden(
  targetEntity: EntityDefinition,
  targetTable: Table,
): boolean {
  return targetEntity.softDelete === true && targetTable["isDeleted"] !== undefined;
}

// Raw read of a target table, always bounded by tenant and ownership — never read a target
// unscoped, a match in a foreign tenant must never surface a row. The tenant bound mirrors
// appendTenantAndSoftDeleteScope (event-store-executor-read-where.ts) — keep in lock-step.
export function selectScopedTargetRows<TRow>(
  target: SearchTarget,
  db: TenantDb,
  ownership: Exclude<OwnershipClause, { kind: "empty" }>,
  query: {
    readonly select: string;
    readonly where: string;
    readonly params: readonly unknown[];
    readonly hideSoftDeleted: boolean;
    readonly suffix?: string;
  },
): Promise<readonly TRow[]> {
  const { entity, table, tableName } = target;
  const params = [...query.params];
  let bounds = "";
  if (table["tenantId"] !== undefined && db.mode === "tenant") {
    params.push(db.tenantId, SYSTEM_TENANT_ID);
    bounds += ` AND ${quoteIdent(physicalColumnName(table, "tenantId"))} IN ($${params.length - 1}, $${params.length})`;
  }
  if (ownership.kind === "sql") {
    const shifted = shiftParams(
      { sqlText: ownership.sqlText, params: ownership.params },
      params.length,
    );
    params.push(...shifted.params);
    bounds += ` AND ${shifted.sqlText}`;
  }
  if (query.hideSoftDeleted && isSoftDeletedTargetHidden(entity, table)) {
    bounds += ` AND ${quoteIdent(physicalColumnName(table, "isDeleted"))} = FALSE`;
  }
  return executeRawQueryRead<TRow>(
    tenantDbRunnerForTable(db, table),
    `SELECT ${query.select} FROM ${quoteIdent(tableName)} WHERE ${query.where}${bounds}${query.suffix ?? ""}`,
    params,
  );
}

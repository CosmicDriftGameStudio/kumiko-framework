import type { EntityDefinition } from "@cosmicdrift/kumiko-types/fields";
import { blindIndexFieldName } from "../crypto/blind-index.ts";
import {
  buildOwnershipClause,
  normalizeAccessEntry,
  type OwnershipClause,
} from "../engine/ownership.ts";
import { SYSTEM_TENANT_ID } from "../engine/types/identifiers.ts";
import type { SessionUser } from "../engine/types/index.ts";
import { ValidationError } from "../errors/index.ts";
import type { EventStoreExecutor } from "./event-store-executor.ts";
import type { ExecutorContext } from "./event-store-executor-context.ts";
import {
  appendShiftedClause,
  applyListFilter,
  collectListFilters,
  deriveParentNarrowHostIds,
  deriveParentNarrowTypes,
  type ListWhere,
} from "./event-store-executor-read-filter.ts";
import { applyListSearch } from "./event-store-executor-read-search.ts";
import { withGlobalParentHosts } from "./parent-ref-global-hosts.ts";
import { resolveReadOwnership } from "./read-ownership.ts";
import { quoteIdent } from "./sql-identifier.ts";
import { physicalColumnName } from "./table-builder.ts";
import { schemaTableName } from "./table-introspection.ts";
import type { TenantDb } from "./tenant-db.ts";

export type ListRuntimeOptions = NonNullable<Parameters<EventStoreExecutor["list"]>[3]>;
export type ListWherePayload = Pick<
  Parameters<EventStoreExecutor["list"]>[0],
  "search" | "filter" | "filters" | "changedSince"
>;
export type FieldReadClause = (field: string) => OwnershipClause;

// Replicates TenantDb's readWhere semantics for the raw list SQL.
function appendTenantAndSoftDeleteScope(
  where: ListWhere,
  ctx: Pick<ExecutorContext, "table" | "softDelete">,
  db: TenantDb,
  trash: "live" | "withDeleted" | "onlyDeleted",
): void {
  if (ctx.table["tenantId"] !== undefined && db.mode === "tenant") {
    where.params.push(db.tenantId, SYSTEM_TENANT_ID);
    where.whereSql.push(
      `${where.colSql("tenantId")} IN ($${where.params.length - 1}, $${where.params.length})`,
    );
  }
  if (ctx.softDelete && ctx.table["isDeleted"] && trash !== "withDeleted") {
    where.whereSql.push(
      `${where.colSql("isDeleted")} = ${trash === "onlyDeleted" ? "TRUE" : "FALSE"}`,
    );
  }
}

// Field-level read access gates filtering, sorting and aggregating the same way it
// gates the projected row: a caller who cannot read a field must not be
// able to probe its values through result counts, ordering or sums.
// Built before the search step — a searchable-reference clause is the
// same probe surface as a filter/sort and must be gated the same way,
// before the reference-match query even runs.
export function createFieldReadClause(
  ctx: Pick<ExecutorContext, "entity" | "table">,
  user: SessionUser,
): FieldReadClause {
  return (field) =>
    buildOwnershipClause(
      user,
      normalizeAccessEntry(
        ctx.entity.fields[declaredFieldOfColumn(ctx.entity, field)]?.access?.read,
      ),
      ctx.table,
    );
}

// Companion columns (<name>Currency, <name>Utc/<name>Tz, <name>Bidx) are table
// keys without a field entry; they hold the declared field's value, so its read rule.
function declaredFieldOfColumn(entity: EntityDefinition, column: string): string {
  if (Object.hasOwn(entity.fields, column)) return column;
  for (const [name, def] of Object.entries(entity.fields)) {
    if (def.type === "money" && column === `${name}Currency`) return name;
    if (def.type === "locatedTimestamp" && (column === `${name}Utc` || column === `${name}Tz`)) {
      return name;
    }
    if (def.type === "text" && def.lookupable === true && column === blindIndexFieldName(name)) {
      return name;
    }
  }
  return column;
}

export type ListWhereBuild =
  | { readonly kind: "empty" }
  | {
      readonly kind: "ready";
      readonly where: ListWhere;
      readonly fieldReadClause: FieldReadClause;
      readonly searchTruncated: boolean;
    };

function assertTrashListAllowed(
  onlyDeleted: boolean,
  softDelete: unknown,
  search: string | undefined,
): void {
  if (onlyDeleted && !softDelete) {
    throw new ValidationError({
      fields: [
        { path: "onlyDeleted", code: "not_soft_delete", i18nKey: "errors.validation.onlyDeleted" },
      ],
    });
  }
  // Soft-deleted rows leave the search index, so a search over the trash would always come back
  // empty; refusing is honest, an empty list would read as "nothing in the trash matches".
  if (onlyDeleted && search) {
    throw new ValidationError({
      fields: [
        { path: "search", code: "search_in_trash", i18nKey: "errors.validation.onlyDeleted" },
      ],
    });
  }
}

function appendChangedSince(where: ListWhere, changedSince: string): void {
  where.params.push(changedSince);
  where.whereSql.push(
    `COALESCE(${where.colSql("modifiedAt")}, ${where.colSql("insertedAt")}) >= $${where.params.length}::timestamptz`,
  );
}

// One WHERE for the row page, its COUNT and the aggregate: ownership, search,
// tenant/soft-delete scope and filters, so all of them see the same rows.
// `empty` means no row can match — callers skip the query.
export async function buildListWhere(
  ctx: ExecutorContext,
  payload: ListWherePayload,
  user: SessionUser,
  db: TenantDb,
  runtimeOptions: ListRuntimeOptions | undefined,
): Promise<ListWhereBuild> {
  const { table, entity, entityName, searchAdapter, streamTenantFor } = ctx;
  const tableName = String(schemaTableName(table));
  const onlyDeleted = runtimeOptions?.onlyDeleted === true;
  assertTrashListAllowed(onlyDeleted, ctx.softDelete, payload.search);
  // The parent-visibility gate lifts its deleted-host predicate for a trash list the same way.
  const includeDeleted = onlyDeleted || runtimeOptions?.includeDeleted === true;

  const gate = { includeDeleted, narrowTypes: deriveParentNarrowTypes(entity, payload) };
  const parentVisibility = await withGlobalParentHosts(
    ctx,
    user,
    db,
    runtimeOptions?.parentVisibility,
    gate,
    { kind: "list", pinnedHostIds: deriveParentNarrowHostIds(entity, payload) },
  );
  // Decide before touching search or the DB: an `empty` ownership skips both paths.
  const ownership = resolveReadOwnership(ctx, tableName, user, db, parentVisibility, gate);
  if (ownership.kind === "empty") return { kind: "empty" };

  const where: ListWhere = {
    whereSql: [],
    params: [],
    colSql: (field) => quoteIdent(physicalColumnName(table, field)),
  };

  const fieldReadClause = createFieldReadClause(ctx, user);

  let searchTruncated = false;
  if (payload.search) {
    // The build-time options.searchAdapter takes precedence; use the runtime override
    // as a fallback because defaultEntityQueryHandler receives the search adapter only
    // at runtime, when createEventStoreExecutor has no server context yet.
    const search = await applyListSearch(
      {
        searchTerm: payload.search,
        searchAdapter: searchAdapter ?? runtimeOptions?.searchAdapter,
        entityName,
        table,
        referenceSearch: runtimeOptions?.referenceSearch,
        parentVisibility: runtimeOptions?.parentVisibility,
        fieldReadClause,
        streamTenantFor,
        user,
        db,
      },
      where,
    );
    if (search.kind === "noMatches") return { kind: "empty" };
    searchTruncated = search.searchTruncated;
  }

  appendTenantAndSoftDeleteScope(
    where,
    ctx,
    db,
    onlyDeleted ? "onlyDeleted" : includeDeleted ? "withDeleted" : "live",
  );
  if (ownership.kind === "sql") appendShiftedClause(where, ownership);
  for (const f of collectListFilters(payload)) {
    applyListFilter(where, f, table, entity, fieldReadClause);
  }
  if (payload.changedSince !== undefined) appendChangedSince(where, payload.changedSince);
  return { kind: "ready", where, fieldReadClause, searchTruncated };
}

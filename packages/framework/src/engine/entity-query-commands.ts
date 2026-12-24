import {
  type DeriveContext,
  type EntityDefinition,
  isSqlDerivedField,
} from "@cosmicdrift/kumiko-types/fields";
import type { QueryHandlerDef } from "@cosmicdrift/kumiko-types/handlers";
import type { ListAggregatePayload } from "@cosmicdrift/kumiko-types/list-aggregate-types";
import type { NamedListFilterCondition } from "@cosmicdrift/kumiko-types/named-list-filters";
import {
  collectReferenceFields,
  enrichRowWithReferences,
  enrichWithReferences,
} from "../db/eagerload.ts";
import type { createEventStoreExecutor } from "../db/event-store-executor.ts";
import { answerListAggregate } from "../db/list-aggregate-labels.ts";
import type { buildEntityTable } from "../db/table-builder.ts";
import type { TenantDb } from "../db/tenant-db.ts";
import { assertUnreachable } from "../utils/index.ts";
import { conventionHandlerDb } from "./entity-cross-tenant.ts";
import type { QueryVerb } from "./entity-handler-checks.ts";
import { entityListRuntime, parentVisibilityFor } from "./entity-list-runtime-options.ts";
import type { IdPayload } from "./entity-write-commands.ts";
import { resolveNamedListFilters } from "./resolve-named-list-filters.ts";
import {
  DEFAULT_GRACE_DAYS,
  isSystemScopedSoftDeleteTable,
  loadRetentionHolds,
  readSoftDeleteGraceDays,
} from "./soft-delete-cleanup.ts";
import type { TenantId } from "./types/identifiers.ts";
import type { HandlerContext, SessionUser } from "./types/index.ts";

type ListPayload = {
  cursor?: string;
  limit?: number;
  search?: string;
  sort?: string;
  sortDirection?: "asc" | "desc";
  // Page-based pagination: offset is 0-based and used with limit instead of
  // cursor. Cursor is more precise for infinite scrolling/live tailing; offset
  // suits traditional pagers (← 1 2 ... N →) where the user can jump directly
  // to "page 7". Only ONE variant per request—when both are set, cursor wins
  // for database stability.
  offset?: number;
  // When true, the executor also returns a `total` value in the response.
  // This adds a database round trip (COUNT(*)), so it is useful only when the
  // pager must render "Page X of Y". Omit it for infinite scrolling or when
  // the total is not needed to avoid the COUNT cost.
  totalCount?: boolean;
  onlyDeleted?: boolean;
  // Screen-level filter—an author-declared WHERE clause applied server-side.
  // It provides three buckets of the same entity without custom pages: each
  // screen has its own filter while all use the same query handler.
  filter?: {
    readonly field: string;
    readonly op: "eq" | "ne" | "lt" | "gt" | "lte" | "gte" | "in" | "containsIgnoreCase";
    readonly value: unknown;
  };
  filters?: readonly NamedListFilterCondition[];
  changedSince?: string;
  fields?: readonly string[];
  namedFilter?: string;
  aggregate?: ListAggregatePayload;
};

// Runs the JS `derive` fields on the row shape the view-model will see (after the SQL fetch,
// reference eagerload and SQL derived values), so a JS derive may read a SQL derived value.
// Clock comes from the handler's tz context, never Temporal.Now.
function augmentDerivedFields(
  rows: readonly Record<string, unknown>[],
  entity: EntityDefinition,
  asOf: Temporal.Instant,
): readonly Record<string, unknown>[] {
  const derived = entity.derivedFields;
  if (derived === undefined) return rows;
  const jsEntries = Object.entries(derived).flatMap(([fieldName, def]) =>
    isSqlDerivedField(def) ? [] : [[fieldName, def.derive] as const],
  );
  if (jsEntries.length === 0) return rows;
  const ctx: DeriveContext = { asOf };
  return rows.map((row) => {
    const out: Record<string, unknown> = { ...row };
    for (const [fieldName, derive] of jsEntries) {
      out[fieldName] = derive(row, ctx);
    }
    return out;
  });
}

export function entityQueryHandlerFn(
  verb: QueryVerb,
  target: {
    readonly name: string;
    readonly entityName: string;
    readonly entity: EntityDefinition;
    readonly table: ReturnType<typeof buildEntityTable>;
    readonly executor: ReturnType<typeof createEventStoreExecutor>;
    readonly excludedFields: readonly string[];
    readonly crossTenantReason: string | undefined;
  },
): QueryHandlerDef["handler"] {
  const { name, entityName, entity, table, executor, excludedFields, crossTenantReason } = target;

  // Server-side eager loading: when the entity has reference fields, the
  // handler resolves the UUIDs against the referenced entities after the
  // main query. The `_refs` property lands on every row; the renderer-side
  // useReferenceLookup stays as a fallback (for apps that write custom
  // handlers by hand without this wrapper).
  const hasRefFields = collectReferenceFields(entity).length > 0;

  const dbFor = (ctx: HandlerContext): TenantDb =>
    conventionHandlerDb(ctx, name, crossTenantReason);

  const withNamedFilters = async (
    payload: ListPayload,
    user: SessionUser,
    ctx: HandlerContext,
  ): Promise<ListPayload> => {
    if (payload.namedFilter === undefined) return payload;
    const named = await resolveNamedListFilters(ctx, user, entityName, payload.namedFilter);
    return { ...payload, filters: [...(payload.filters ?? []), ...named] };
  };

  // The trash hint shows the period the cleanup job enforces; global entities have no tenant config, so the job uses the default.
  // Rows under a retention hold stay longer, each until its own date, so there is no one period to show.
  const trashRetention = async (ctx: HandlerContext, db: TenantDb, tenantId: TenantId) => {
    const isSystemScoped = isSystemScopedSoftDeleteTable(table, entity);
    const holds = isSystemScoped
      ? undefined
      : await loadRetentionHolds({ db, registry: ctx.registry, tenantId, now: ctx.tz.now() });
    const isHeld = holds?.has(entityName) ?? entity.retention?.strategy === "blockDelete";
    if (isHeld) return {};
    return {
      retentionDays: isSystemScoped
        ? DEFAULT_GRACE_DAYS
        : await readSoftDeleteGraceDays(ctx.config),
    };
  };

  const listHandler: QueryHandlerDef["handler"] = async (query, ctx) => {
    // Pass the SearchAdapter from ctx through so payload.search is executed
    // against Meilisearch/InMem at runtime (remote combobox search). The
    // executor is built at definition time and cannot know the adapter, so the
    // runtime override supplies it.
    const requestPayload = query.payload as ListPayload; // @cast-boundary engine-payload
    const listPayload = await withNamedFilters(requestPayload, query.user, ctx);
    const db = dbFor(ctx);
    const { runtimeOptions, eagerLoadViewer, resolveEntity } = entityListRuntime(
      ctx,
      entityName,
      query.user,
    );
    if (listPayload.aggregate !== undefined) {
      return answerListAggregate(
        executor,
        { ...listPayload, aggregate: listPayload.aggregate },
        query.user,
        db,
        runtimeOptions,
        { entity, resolveEntity, viewer: eagerLoadViewer },
      );
    }
    const result = await executor.list(
      excludedFields.length > 0 ? { ...listPayload, excludeFields: excludedFields } : listPayload,
      query.user,
      db,
      runtimeOptions,
    );
    const enrichedRows = hasRefFields
      ? await enrichWithReferences(result.rows, entity, resolveEntity, db, eagerLoadViewer)
      : result.rows;
    const retention =
      listPayload.onlyDeleted === true ? await trashRetention(ctx, db, query.user.tenantId) : {};
    // JS derives read fields the selection may have left out.
    return {
      ...result,
      ...retention,
      rows:
        listPayload.fields === undefined
          ? augmentDerivedFields(enrichedRows, entity, ctx.tz.now())
          : enrichedRows,
    };
  };

  const detailHandler: QueryHandlerDef["handler"] = async (query, ctx) => {
    const db = dbFor(ctx);
    const payload = query.payload as IdPayload; // @cast-boundary engine-payload
    const row = await executor.detail(payload, query.user, db, {
      parentVisibility: parentVisibilityFor(ctx, query.user),
    });
    if (row === null || !hasRefFields) return row;
    return enrichRowWithReferences(row, entity, (ref) => ctx.registry.getEntity(ref), db, {
      user: query.user,
      parentVisibility: parentVisibilityFor(ctx, query.user),
    });
  };

  switch (verb) {
    case "list":
      return listHandler;
    case "detail":
      return detailHandler;
    default:
      return assertUnreachable(verb, "query verb");
  }
}

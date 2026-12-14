import type { CursorResult } from "./cursor-types.ts";
import type { EntityDefinition } from "./fields.ts";
import type { SessionUser, WriteResult } from "./handlers.ts";
import type { DeleteContext, SaveContext } from "./hooks.ts";
import type { EntityId, TenantId } from "./identifiers.ts";
import type { ListAggregatePayload, ListAggregateResult } from "./list-aggregate-types.ts";
import type { SchemaTable } from "./schema-table-types.ts";
import type { SearchAdapter } from "./search-adapter.ts";
import type { TenantDb } from "./tenant-db-types.ts";

// Read-time gate for join-row entities (EntityDefinition.parentRef): the
// registered-entity map the SQL clause checks host candidates against.
// Lives here (not in db/parent-ref-clause.ts) because the Registry only
// exists at request time — the same extension-point shape as
// referenceSearch/referenceSort below.
export type ParentVisibilityOption = {
  readonly entities: ReadonlyMap<string, EntityDefinition>;
  // Projection (read-model) entities by source, with their projection table. Only the file-owner
  // gate reads them; they stay out of `entities` and `resolveTable` so every other consumer
  // keeps rejecting a read-model name.
  readonly readModelEntities?: ReadonlyMap<
    string,
    { readonly entity: EntityDefinition; readonly table: SchemaTable }
  >;
  // Whether a query handler grants the viewer's roles the entity. The read gate
  // (EntityDefinition.readGate) treats a host or file owner without one as unreadable;
  // absent means no entity passes that check.
  readonly canReadEntity?: (entityName: string) => boolean;
  // A query handler of the host must admit the viewer's roles; row-level rules alone would let a
  // role without any handler access to the host see its join rows. A host without query handlers
  // is decided by row rules only.
  readonly canReadHostByRole?: (entityName: string) => boolean;
  // The table the executor reads the entity from (a backingTable differs from the field-derived one).
  readonly resolveTable?: (entityName: string) => SchemaTable;
  // Readable ids per global host entity, resolved in the system scope before a tenant-scoped
  // statement whose row level security hides the system tenant rows those hosts live on.
  readonly globalHostIds?: ReadonlyMap<string, readonly string[]>;
};

// Writes apply the same parent-ref read-gate as detail, so a join row whose host the
// caller cannot read is not writable either. Absent → ungated, like detail without it.
export type ParentVisibilityGateOption = { readonly parentVisibility?: ParentVisibilityOption };

// Runs the caller's preSave hooks against changes not yet persisted, for
// the executor's create()/update() only — restore/delete/forget have no
// `changes` to shape. See HandlerContext.runPreSave for how this gets bound
// to a specific handler name + AppContext.
export type PreSaveRunner = (
  changes: Record<string, unknown>,
  previous: Readonly<Record<string, unknown>>,
  isNew: boolean,
) => Promise<Record<string, unknown>>;

// Cross-tenant verbs on a foreign row (create: into the target tenant's stream): stream, event tenant and PII key follow the row's tenant
// while the acting user stays the operator. Honored on a system-mode db or a tenant-mode db bound
// to exactly that tenant (ctx.tenants.writeTarget). update/delete/restore: must equal the loaded row's
// tenant. create: payload.tenantId, if set, must equal it. Anything else fails the write.
export type StreamTenantOption = { readonly streamTenantId?: TenantId | undefined };

// Why a framework system-user write may reach a locked row. Statutory deletion (retention)
// and Art. 17 erasure must succeed on locked rows; any other system write stays blocked.
export const WritePurposes = { retention: "retention", erasure: "erasure" } as const;
export type WritePurpose = (typeof WritePurposes)[keyof typeof WritePurposes];

// The executor refuses to update or delete a row that meets the entity's `lockedWhen`.
// Exempt: forget, a framework system user that names a `writePurpose`, and a call that
// sets `unsafeSkipLockGuard` (server code unlocking a row on purpose; applies to that one call).
export type LockGuardOption = {
  readonly unsafeSkipLockGuard?: boolean;
  readonly writePurpose?: WritePurpose;
};

export type ListRuntimeOptions = {
  readonly searchAdapter?: SearchAdapter;
  // Trash query: skip the implicit `isDeleted = FALSE` filter so soft-
  // deleted rows are returned too. Tenant + ownership clauses still apply
  // — includeDeleted only relaxes the soft-delete predicate, never the
  // visibility ones, so it can ride untrusted query input safely.
  readonly includeDeleted?: boolean;
  // Trash list: only soft-deleted rows. Same visibility rules as includeDeleted;
  // mutually exclusive with it and only valid for softDelete entities.
  readonly onlyDeleted?: boolean;
  // A text search also matches `searchable: true` reference
  // fields (and the implicit tenantId→tenant.name row-meta reference) by
  // their target row's labelField, not just the raw FK column. Only
  // available at request time (registry access), so it rides the same
  // runtime-override extension point as searchAdapter. `fields` and
  // `resolveEntity` travel together — one without the other silently
  // no-ops, so they're grouped instead of two independent optionals.
  readonly referenceSearch?: {
    readonly fields: ReadonlyArray<{
      readonly fieldName: string;
      readonly targetEntityName: string;
      readonly labelField: string;
    }>;
    readonly resolveEntity: (entityName: string) => EntityDefinition | undefined;
    // The table the executor reads the target from (a backingTable differs from the field-derived one).
    readonly resolveTable?: (entityName: string) => SchemaTable;
    // hasMany relations declared searchable: a parent matches when a child row matches the term.
    readonly childRelations?: ReadonlyArray<{
      readonly childEntityName: string;
      readonly foreignKey: string;
      readonly searchableFields: readonly string[];
    }>;
  };
  // `sortable: true` reference fields order by the target row's
  // labelField instead of the raw FK column. Same request-time registry
  // dependency (and the same fields/resolveEntity pairing) as referenceSearch.
  readonly referenceSort?: {
    readonly fields: ReadonlyArray<{
      readonly fieldName: string;
      readonly targetEntityName: string;
      readonly labelField: string;
    }>;
    readonly resolveEntity: (entityName: string) => EntityDefinition | undefined;
    // The table the executor reads the target from (a backingTable differs from the field-derived one).
    readonly resolveTable?: (entityName: string) => SchemaTable;
  };
  // Join-row read-gate (EntityDefinition.parentRef) — same request-time
  // registry dependency as referenceSearch/referenceSort above.
  readonly parentVisibility?: ParentVisibilityOption;
  // SQL derived fields (EntityDefinition.derivedFields with `sql`): the entity resolver and the
  // read clock (`today` as PlainDate ISO in the tenant timezone, `now` as Instant ISO). Without
  // it SQL derived fields are not computed.
  readonly derivedSql?: {
    readonly resolveEntity: (entityName: string) => EntityDefinition | undefined;
    readonly resolveTable: (entityName: string) => SchemaTable;
    // Whether a query handler grants the viewer's roles the entity, the gate live signals use too.
    readonly canReadEntity: (entityName: string) => boolean;
    readonly today: string;
    readonly now: string;
  };
};

// `value: null` with `eq`/`ne` filters on IS NULL / IS NOT NULL. `filter` and `filters` are
// AND-joined; there is no OR and no exists filter. `containsIgnoreCase` is a case-insensitive
// substring match on text fields (any other field type matches nothing).
export type ListFilterOption = {
  readonly field: string;
  readonly op: "eq" | "ne" | "lt" | "gt" | "lte" | "gte" | "in" | "containsIgnoreCase";
  readonly value: unknown;
};

export type ListAggregateRequest = {
  readonly search?: string | undefined;
  readonly filter?: ListFilterOption | undefined;
  readonly filters?: readonly ListFilterOption[] | undefined;
  readonly aggregate: ListAggregatePayload;
};

// The executor runs uuid aggregates only (event-store-executor-context.ts rejects any other idType), so a save it returns always carries the string aggregate id.
export type ExecutorSaveContext = SaveContext & { readonly id: string };

export type ExecutorCreateOptions = StreamTenantOption &
  ParentVisibilityGateOption & { preSave?: PreSaveRunner };

export type ExecutorUpdateOptions = StreamTenantOption &
  LockGuardOption &
  ParentVisibilityGateOption & {
    skipOptimisticLock?: boolean;
    skipUnchanged?: boolean;
    // A verb declared in the entity's `verbs`: appended as `<entity>.<verb>` instead of `<entity>.updated`;
    // a verb with a transition sets its field and checks the current state.
    verb?: string;
    // Server-code only (never forwarded by the generic update handler): also
    // update a soft-deleted row, e.g. to move it with its parent so a later
    // restore lands consistently. Tenant and ownership checks still apply;
    // the row stays deleted.
    includeDeleted?: boolean;
    preSave?: PreSaveRunner;
    // Declarative precondition for a "genau einmal"-transition:
    // field/value pairs the row must still hold at write
    // time — a `null` expected value matches a null field. Re-read fresh,
    // atomically with the write's stream version (not the payload's stale
    // `previous`), so a concurrent writer that already moved the row on is
    // caught even when it doesn't collide with the stream-version check.
    // Mismatch fails the whole update with PreconditionFailedError instead
    // of applying it.
    // Scalars only (string/number/boolean/null) — the check is `!==`, so an
    // object/Date/Instant value would compare by reference and silently
    // never match; a timestamp precondition needs its own scalar mirror
    // field to check against, not the compound value itself. Also plain
    // columns only: the check reads raw column values (no decrypt pass),
    // so a pii/encrypted field can't be used here.
    expect?: Readonly<Record<string, string | number | boolean | null>>;
  };

export type EntityHistoryEntry = {
  readonly version: number;
  readonly at: Temporal.Instant;
  readonly by: string;
  // A lifecycle verb (created, updated, deleted, restored, forgotten) or a verb declared in entity.verbs.
  readonly verb: string;
  readonly changes: Readonly<Record<string, unknown>>;
};

// `Row` is the shape list()/detail() hand back; create/update payloads stay untyped. The default
// keeps every untyped use compiling, and an executor typed to an entity row stays assignable to it.
export type EventStoreExecutor<Row extends Record<string, unknown> = Record<string, unknown>> = {
  create: (
    payload: Record<string, unknown>,
    user: SessionUser,
    db: TenantDb,
    options?: ExecutorCreateOptions,
  ) => Promise<WriteResult<ExecutorSaveContext>>;

  update: (
    payload: { id: EntityId; version?: number | undefined; changes: Record<string, unknown> },
    user: SessionUser,
    db: TenantDb,
    options?: ExecutorUpdateOptions,
  ) => Promise<WriteResult<ExecutorSaveContext>>;

  // All or nothing: every row runs the checks of create/update, all events go into the log with one
  // statement and one optimistic check per stream, and the projection runs in one savepoint. Write hooks
  // run once for the handler, not per row.
  createMany: (
    payloads: readonly Record<string, unknown>[],
    user: SessionUser,
    db: TenantDb,
    options?: ExecutorCreateOptions,
  ) => Promise<WriteResult<readonly ExecutorSaveContext[]>>;

  updateMany: (
    payloads: readonly {
      id: EntityId;
      version?: number | undefined;
      changes: Record<string, unknown>;
    }[],
    user: SessionUser,
    db: TenantDb,
    options?: ExecutorUpdateOptions,
  ) => Promise<WriteResult<readonly ExecutorSaveContext[]>>;

  delete: (
    payload: { id: EntityId },
    user: SessionUser,
    db: TenantDb,
    options?: StreamTenantOption &
      LockGuardOption &
      ParentVisibilityGateOption & {
        // Same precondition as update's `expect`: fail with PreconditionFailedError when the
        // row no longer holds these plain-column values, checked atomically with the stream version.
        expect?: Readonly<Record<string, string | number | boolean | null>>;
      },
  ) => Promise<WriteResult<DeleteContext>>;

  // Hard-purge (Art. 17 erasure). Like delete, but emits `<entity>.forgotten`
  // which hard-deletes the row even for softDelete entities — and, being an
  // auto-verb replayed by the implicit projection, the erasure survives a
  // rebuild (created → forgotten → row gone). Reaches soft-deleted rows too.
  forget: (
    payload: { id: EntityId },
    user: SessionUser,
    db: TenantDb,
    options?: StreamTenantOption & ParentVisibilityGateOption,
  ) => Promise<WriteResult<DeleteContext>>;

  restore: (
    payload: { id: EntityId },
    user: SessionUser,
    db: TenantDb,
    options?: StreamTenantOption & ParentVisibilityGateOption,
  ) => Promise<WriteResult<ExecutorSaveContext>>;

  list: (
    payload: {
      cursor?: string | undefined;
      limit?: number | undefined;
      search?: string | undefined;
      sort?: string | undefined;
      sortDirection?: "asc" | "desc" | undefined;
      offset?: number | undefined;
      totalCount?: boolean | undefined;
      /** Reads and returns only these fields plus id and version; derived fields are not computed. A name that is no stored field fails with a validation error. */
      readonly fields?: readonly string[] | undefined;
      /** Never reads or returns these fields; a `fields` entry naming one fails like an unknown field. */
      readonly excludeFields?: readonly string[] | undefined;
      filter?: ListFilterOption | undefined;
      // User-chosen faceted filters (dynamic, additive to the static
      // `filter`). All combined with AND.
      filters?: readonly ListFilterOption[] | undefined;
      /** ISO timestamp: only rows created or changed at or after it. A row never changed has a
       *  null modified_at, so the cut is on COALESCE(modified_at, inserted_at). */
      readonly changedSince?: string | undefined;
    },
    user: SessionUser,
    db: TenantDb,
    /** Per-call SearchAdapter override. When the
     *  executor didn't get a SearchAdapter via Options at build time
     *  (defaultEntityQueryHandler path), the caller (handler) can pass
     *  one from ctx.services.searchAdapter here at runtime.
     *  options.searchAdapter (build-time) wins — the runtime override
     *  is the fallback for the default wrapper. */
    runtimeOptions?: ListRuntimeOptions,
  ) => Promise<CursorResult<Row>>;

  /** Groups and measures over the same WHERE as `list` (filters, search, ownership, field-read gates); paging and sort are ignored. */
  aggregate: (
    payload: ListAggregateRequest,
    user: SessionUser,
    db: TenantDb,
    runtimeOptions?: ListRuntimeOptions,
  ) => Promise<ListAggregateResult>;

  detail: (
    payload: { id: EntityId },
    user: SessionUser,
    db: TenantDb,
    options?: { readonly parentVisibility?: ParentVisibilityOption },
  ) => Promise<Row | null>;

  history: (
    payload: { id: EntityId },
    user: SessionUser,
    db: TenantDb,
    options?: StreamTenantOption & ParentVisibilityGateOption,
  ) => Promise<readonly EntityHistoryEntry[] | null>;

  /** `ids` limits the fold to these aggregates; an empty list returns no rows. */
  listAsOf: (
    payload: { asOf: Temporal.Instant; ids?: readonly EntityId[] | undefined },
    user: SessionUser,
    db: TenantDb,
    options?: StreamTenantOption,
  ) => Promise<readonly Readonly<Record<string, unknown>>[]>;
};

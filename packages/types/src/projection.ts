import type { IrreversibleWithoutEntryHandler, RunIn } from "./config.ts";
import type { StoredEvent } from "./event-store-types.ts";
import type { ExecutorManagedRunner } from "./executor-brand.ts";
import type { EntityDefinition } from "./fields.ts";
import type { TenantId } from "./identifiers.ts";
import type { MultiStreamApplyContext } from "./multi-stream-apply-context-types.ts";
import type { SchemaTable } from "./schema-table-types.ts";

// Projections hand their table to apply() so user code writes upserts/updates directly
// instead of through a framework-managed reducer. SchemaTable keeps typed paths inside
// apply() but erases the column union, so framework code needs no schema shape per user table.
export type ProjectionTable = SchemaTable;

// Single-stream projection apply: runs inline in the write-TX of the event
// it projects. Gets the event, the TX-scoped ExecutorManagedRunner, and the
// projection's own `table` (already erased to ProjectionTable). Write through
// THAT table — it is the only ES-blessed write into a managed projection
// outside the executor, and it is reachable only here (an arbitrary handler
// has no such arg), so the write-brand cannot be bypassed by closing over the
// branded table constant. Inline projections must not spawn further events
// (no ctx) because they run inside the command's transaction and the framework
// guarantees a single commit boundary per command.
//
// Generic over payload shape. Default = Record<string, unknown> preserves
// backward-compatible behavior; concrete apply handlers annotate
// `SingleStreamApplyFn<MyPayload>` for typed event.payload access. The
// `table` parameter is additive — 2-arg applies (event, tx) remain valid.
export type SingleStreamApplyFn<TPayload = Record<string, unknown>> = (
  event: StoredEvent<TPayload>,
  tx: ExecutorManagedRunner,
  table: ProjectionTable,
) => Promise<void>;

// Multi-stream projection apply: runs asynchronously via the event-dispatcher
// with its own cursor. Gets the event, tx, and a ctx surface for emitting
// follow-up events (saga / process-manager pattern). ctx.appendEvent +
// ctx.loadAggregate are the Marten-equivalent of IProjectionSession — write
// cross-aggregate reactions here, not in single-stream projections.
export type MultiStreamApplyFn<TPayload = Record<string, unknown>> = (
  event: StoredEvent<TPayload>,
  tx: ExecutorManagedRunner,
  ctx: MultiStreamApplyContext,
) => Promise<void>;

// Row id an extension writes for a source event when it is not the event's
// aggregateId (e.g. a tenant-salted uuidv5 over tenantId + aggregateId).
export type ProjectionRowIdOf = (source: Pick<StoredEvent, "tenantId" | "aggregateId">) => string;

export type ProjectionDefinition = {
  readonly name: string;
  // One or more entity names whose events feed this projection. Event-types
  // are matched in `apply` (e.g. "unit.created") — `source` is only used to
  // index projections so the executor doesn't scan all projections on every
  // write.
  readonly source: string | readonly string[];
  // Additional aggregate-types whose events the rebuild replay must include
  // beyond `source`. Fed by r.extendEntityProjection — an extension can react
  // to events on foreign streams (e.g. "field-definition") while `source`
  // keeps meaning "the owning entity" for consumers like soft-delete-cleanup.
  readonly extraSources?: readonly string[];
  // Per extra aggregate-type: the row id the projection's applies write for
  // its events. The rebuild's ghost-row guard counts a live row as backed when
  // its id is the derived id of a source event of that type.
  readonly extraSourceRowIds?: Readonly<Record<string, ProjectionRowIdOf>>;
  // Table the projection materializes into. User owns the schema —
  // framework just guarantees the TX and event delivery.
  readonly table: ProjectionTable;
  // Optional: the EntityDefinition the table was built from, for projections
  // without an r.entity registration — lets boot-time GDPR guards see
  // pii/tenantOwned fields that feature.entities (r.entity-only) would miss.
  readonly entity?: EntityDefinition;
  // Keyed by fully-qualified event type ("<aggregate>.<verb>", e.g. "unit.created").
  // Missing keys are silently skipped — a projection declares only the events it
  // cares about.
  readonly apply: Readonly<Record<string, SingleStreamApplyFn>>;
  // Auto-registered projection (one per r.entity) that exists ONLY to
  // make rebuildProjection work for entity-tables. Live writes go through
  // the EventStoreExecutor directly — firing the implicit apply inline
  // would double-write into the same table. The inline-projection-runner
  // skips entries with this flag; rebuildProjection treats them
  // identically to explicit projections. Explicit r.projection definitions on the
  // same table are merged in at registry build so the rebuild replays their columns.
  readonly isImplicit?: boolean;
  // Column of `table` that holds the id of the tenant a row is ABOUT, for rows kept under another
  // tenant (or the system tenant). Tenant destruction deletes every row whose column equals the
  // destroyed tenant, so the destroyed tenant leaves no reference behind.
  readonly tenantRef?: string;
};

// Extension merged into an entity's implicit projection at registry build.
// Lets a bundled feature that writes into the HOST entity's table via events
// (custom-fields pattern) hook those event types into the entity's rebuild
// replay — without it, a rebuild resets everything the extension wrote.
// Live delivery stays with the extension's own MSP: implicit projections are
// skipped by the inline runner, so the apply here runs ONLY during rebuild.
// Every extension apply must be idempotent: applying the same event again must set the same
// state (assign, never add or append). Live delivery runs through the extension's own MSP with
// its own cursor, so an event the entity rebuild replays before the fence can still be applied
// once more by that MSP onto the swapped-in table.
export type EntityProjectionExtension = {
  // Aggregate-types beyond the entity's own stream whose events the rebuild
  // must scan (e.g. "field-definition"). Omit when all extension events are
  // appended on the host entity's stream.
  readonly sources?: readonly string[];
  // The row id this extension's applies write for events on `sources` when it
  // is not the aggregateId. The rebuild's ghost-row guard counts a live row as
  // backed when its id is rowIdOf of a source event. Requires `sources`.
  readonly rowIdOf?: ProjectionRowIdOf;
  // Keyed by fully-qualified event type. Must not collide with the entity's
  // built-in lifecycle applies (<entity>.created/updated/...) or another
  // extension — collisions fail at boot.
  readonly apply: Readonly<Record<string, SingleStreamApplyFn>>;
};

// Per-lifecycle error policy for a MultiStreamProjection. Mirrors Marten's
// Projections.Errors / Projections.RebuildErrors split — a projection can
// be lenient during steady-state delivery but strict during rebuild (or
// vice versa).
export type MspErrorPolicy = {
  // When the apply handler throws: log the error, advance the cursor past
  // the offending event, and keep delivering. Default false — current
  // strict behaviour: retry up to maxAttempts, then mark the consumer
  // status="dead" and pause delivery. Use for best-effort sinks
  // (notifications, webhooks) where a single bad event should not stall
  // the whole consumer.
  readonly skipApplyErrors?: boolean;
};

export type MspErrorMode = {
  // Applied during steady-state dispatcher delivery.
  readonly continuous?: MspErrorPolicy;
  // Applied during rebuildProjection() / backfill passes. When omitted,
  // rebuild inherits continuous — explicit override common for "strict
  // during rebuild, lenient in production" patterns.
  readonly rebuild?: MspErrorPolicy;
};

// Declared opt-in for a MultiStreamProjection that folds events of every tenant into rows of exactly one
// target tenant (operator figures in a house tenant). Counted in the escape-hatch metric and audited as
// "cross-tenant-read" like the crossTenantReads grant; see decisions.md 2026-12-14.
export type MspCrossTenantGrant = {
  readonly targetTenant: TenantId | (() => TenantId);
  readonly reason: string;
};

// Marten-style MultiStreamProjection: aggregates events from many streams
// into one cross-cutting read-model. Unlike ProjectionDefinition (single-
// source, inline in the write-TX), an MSP is ASYNC — the event-dispatcher
// picks events off the log via its own cursor. DB writes through the apply
// runner commit atomically with the cursor; side effects outside it (jobs,
// external calls, derivatives) are at-least-once and must be idempotent.
//
// Use for Sagas / process managers, customer-centric views that span
// multiple aggregate types, cross-feature aggregations, audit logs. With
// `table` omitted, the MSP becomes a pure side-effect consumer — sending
// notifications, posting webhooks, updating an external system. Marten's
// equivalent of a subscription / event listener, without a separate API.
export type MultiStreamProjectionDefinition = {
  readonly name: string;
  // Optional: omit for side-effect-only handlers (notifications, external
  // system sync). When present, setupTestStack auto-pushes the table.
  readonly table?: ProjectionTable;
  // Keyed by fully-qualified event type. Unlike a single-stream projection,
  // there is no source-entity hint — the MSP declares the event types it
  // cares about directly. Extract the identity/grouping key inside the
  // apply handler from the event payload.
  readonly apply: Readonly<Record<string, MultiStreamApplyFn>>;
  // Without it the apply runs for the event's own tenant. With it the apply runs in the tenant scope of
  // targetTenant, so every row it writes belongs to that tenant. Events of other tenants are measured and audited.
  readonly crossTenant?: MspCrossTenantGrant;
  // Same contract as ProjectionDefinition.tenantRef; requires `table`.
  readonly tenantRef?: string;
  // How the dispatcher handles apply-throws. Default strict (retry + dead).
  readonly errorMode?: MspErrorMode;
  // Which deploy-lane runs this MSP's dispatcher. Default "worker". MSPs
  // share a single consumer-row per MSP name with SKIP LOCKED, so "both"
  // is safe semantically (API + Worker race for each event; exactly one
  // wins). Use "api" for MSPs that need in-process state on the API
  // (rare); use "both" only when genuinely load-balancing is helpful.
  readonly runIn?: RunIn;
  // Delivery semantics across multi-instance deploys:
  //   "shared"       (default) — one cursor across all dispatcher instances,
  //                   SKIP LOCKED serialises to one consumer turn at a time;
  //                   apply's DB writes commit with the cursor, side effects are
  //                   at-least-once. The right choice for side-effects with
  //                   any downstream state: notifications, external APIs,
  //                   projection tables, audit rows.
  //   "per-instance" — one cursor PER dispatcher instance, so every process
  //                   delivers every event. Required for push-to-local-
  //                   subscribers (SSE, in-memory caches): a split-deploy
  //                   where API instance B emits an event that API instance
  //                   A's clients also need to see. Handler MUST be
  //                   side-effect-free relative to the DB — it only reaches
  //                   in-process structures — otherwise each instance
  //                   writes duplicate rows. Misuse = duplicated side
  //                   effects, not a safety property.
  readonly delivery?: "shared" | "per-instance";
  // Where the consumer's cursor starts on its FIRST registration. Default
  // "beginning" replays the full log. "now" seeds the cursor at the current
  // MAX(events.id) so mounting the MSP into an existing app does not
  // retroactively fire side effects for historical events. Only affects the
  // first registration — an existing cursor row is never clobbered.
  readonly startFrom?: "beginning" | "now";
  // Without it the consumer's direct forget, hard delete, kms.eraseKey and readAsInstruction writes are refused.
  readonly irreversibleWithoutEntryHandler?: IrreversibleWithoutEntryHandler;
};

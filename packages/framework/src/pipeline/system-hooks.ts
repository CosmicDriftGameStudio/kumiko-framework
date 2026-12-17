import type { EntityDefinition } from "@cosmicdrift/kumiko-types/fields";
import type { EntityId } from "@cosmicdrift/kumiko-types/identifiers";
import {
  SEARCH_INDEXED_EVENT_TYPE,
  SOURCE_CHANGED_EVENT_TYPE,
} from "@cosmicdrift/kumiko-types/search-indexed-event-type";
import { isPlainObject } from "@cosmicdrift/kumiko-types/type-guards";
import {
  type AccessInvalidationScope,
  readNonEmptyStringArray,
  type SseBroker,
} from "../api/sse-broker.ts";
import {
  configuredPiiSubjectKms,
  decryptPiiFieldValues,
  isPiiCiphertext,
  PII_ERASED_SENTINEL,
} from "../crypto/index.ts";
import { collectSearchableSubjectFields } from "../crypto/subject-resolver.ts";
import { AGGREGATE_TRANSFERRED_EVENT_TYPE } from "../crypto/system-event-pii.ts";
import { rehydrateCompoundTypes } from "../db/compound-types.ts";
import type { DbConnection, DbRow } from "../db/connection.ts";
import { createTenantDb, entityTableFromRegistry } from "../db/index.ts";
import type { TenantDb } from "../db/tenant-db.ts";
import { tenantChannel } from "../engine/constants.ts";
import type { AppContext, Registry, TenantId } from "../engine/types/index.ts";

import { InternalError } from "../errors/index.ts";
import type { StoredEvent } from "../event-store/index.ts";
import { createFallbackLogger } from "../logging/utils.ts";
import type { SearchAdapter, SearchDocument } from "../search/types.ts";
import { mapWithConcurrency } from "../utils/map-with-concurrency.ts";
import type { EventConsumer } from "./event-dispatcher.ts";

const log = createFallbackLogger("kumiko:search");

// --- Search Index Consumer (async, via event-dispatcher) ---
//
// Search indexing runs as an async EventConsumer through the event dispatcher,
// rather than as a synchronous postSave/postDelete hook. This mirrors Marten's
// ISubscription pattern: one async path for all non-inline side effects.
//
// Event → Search-Op Mapping:
//
//   <entity>.created     → index(tenantId, doc)   // state = event.payload
//   <entity>.updated     → index(tenantId, doc)   // state read from the live projection row
//   <entity>.restored    → index(tenantId, doc)   // state = event.payload.previous
//   <entity>.deleted      → remove(tenantId, type, id)
//   <entity>.forgotten    → remove(tenantId, type, id)
//   <entity>.<named>      → index or remove, state read from the live
//                          projection row — a named domain event carries
//                          only a payload slice, not the full entity, so
//                          there's no fixed shape to reconstruct state from
//                          as there is for created/restored.
//                          Only queried when the entity declares searchable
//                          fields/extensions; no row (hard/soft-deleted) →
//                          remove, same as the deleted branch.
//
// Sensitive fields never reach this consumer for created/restored —
// event-store-executor.ts strips them before they land in the event log.
// The projection-row path (named events) reads them from the live table
// instead, so the same sensitive+searchable boot-guard (entity-handler.ts)
// keeps them out there too.
//
// batchHandler collapses a turn's events to one search-op per
// (tenantId, entityType, entityId) and issues one indexBatch/removeBatch
// call per tenant instead of one round-trip per event; handler stays the
// per-event fallback the dispatcher uses when a batch throws.
export const SEARCH_CONSUMER_NAME = "system:consumer:search";

// One resolved search operation: either the
// document to (re-)index or the entityType/entityId to remove. One event can
// yield several (a transfer removes in the source tenant and indexes in the destination). A
// discriminated union so the batch collapse step (last op per key wins)
// doesn't need to special-case index vs remove.
export type SearchOperation =
  | { readonly kind: "index"; readonly tenantId: TenantId; readonly doc: SearchDocument }
  | {
      readonly kind: "remove";
      readonly tenantId: TenantId;
      readonly entityType: string;
      readonly entityId: EntityId;
    };

type AggregateTransferredPayload = {
  readonly aggregateType: string;
  readonly aggregateId: string;
  readonly sourceTenantId: TenantId;
  readonly destinationTenantId: TenantId;
};

function isAggregateTransferredPayload(payload: unknown): payload is AggregateTransferredPayload {
  return (
    isPlainObject(payload) &&
    typeof payload["aggregateType"] === "string" &&
    typeof payload["aggregateId"] === "string" &&
    typeof payload["sourceTenantId"] === "string" &&
    typeof payload["destinationTenantId"] === "string"
  );
}

async function indexOperationFromState(
  entityName: string,
  entityId: EntityId,
  tenantId: TenantId,
  rawState: Record<string, unknown>,
  ctx: AppContext,
  registry: Registry,
): Promise<SearchOperation | undefined> {
  const state = await decryptSearchableSubjectFields(entityName, rawState, registry);
  // skip: erased subject — drop the doc so a rebuild cannot resurrect plaintext.
  if (hasErasedSearchableSubjectField(entityName, state, registry)) {
    return { kind: "remove", tenantId, entityType: entityName, entityId };
  }
  const doc = await buildSearchDocument(
    entityName,
    entityId,
    state,
    registry,
    consumerTenantDb(ctx, tenantId, entityName, entityId),
  );
  // skip: entity isn't searchable (no searchable fields declared)
  if (!doc) return undefined;
  return { kind: "index", tenantId, doc };
}

// Named domain event: no fixed payload shape to reconstruct state from, so the
// live projection row is the source.
async function indexOperationFromProjectionRow(
  entityName: string,
  entityId: EntityId,
  tenantId: TenantId,
  ctx: AppContext,
  registry: Registry,
): Promise<SearchOperation | undefined> {
  // Only worth a projection read when the entity actually declared searchable
  // fields/extensions — same check buildSearchDocument makes, done here first
  // so a non-searchable entity's named events stay a no-op.
  const entity = registry.getEntity(entityName);
  const isSearchable =
    entity !== undefined &&
    (registry.getSearchableFields(entityName).length > 0 ||
      registry.getSearchPayloadExtensions(entityName).length > 0);
  // skip: entity declares no searchable fields/extensions — nothing to
  // index, stays a no-op with no extra query, same as before.
  if (!entity || !isSearchable) return undefined;

  const row = await readLiveProjectionRow(ctx, registry, entityName, entity, tenantId, entityId);
  // skip: no live row (hard-deleted stream, or soft-deleted) — same
  // outcome as the deleted/forgotten branch.
  if (!row) return { kind: "remove", tenantId, entityType: entityName, entityId };
  return indexOperationFromState(entityName, entityId, tenantId, row, ctx, registry);
}

// tenant-handover moved the row and its stream; the index follows: drop the document in the
// source tenant and index the moved row in the destination tenant.
async function resolveTransferredAggregate(
  event: StoredEvent,
  ctx: AppContext,
  registry: Registry,
): Promise<readonly SearchOperation[]> {
  if (!isAggregateTransferredPayload(event.payload)) {
    throw new InternalError({
      message: `search consumer: malformed ${AGGREGATE_TRANSFERRED_EVENT_TYPE} payload on event ${event.id}`,
    });
  }
  const { aggregateType, aggregateId, sourceTenantId, destinationTenantId } = event.payload;
  // skip: transferAggregateStreams appends the marker in the destination tenant; any other
  // tenant on the event is a forged marker and must not drop documents of sourceTenantId.
  if (event.tenantId !== destinationTenantId) return [];
  const destinationOp = await indexOperationFromProjectionRow(
    aggregateType,
    aggregateId,
    destinationTenantId,
    ctx,
    registry,
  );
  // skip: not a searchable entity (e.g. fileRef) — nothing was indexed in either tenant.
  if (!destinationOp) return [];
  return [
    { kind: "remove", tenantId: sourceTenantId, entityType: aggregateType, entityId: aggregateId },
    destinationOp,
  ];
}

// Resolves what one event implies for the search index, without touching
// the adapter — same decision tree the old per-event handler ran inline.
async function resolveSearchOperation(
  event: StoredEvent,
  ctx: AppContext,
  registry: Registry,
): Promise<readonly SearchOperation[]> {
  if (event.type === AGGREGATE_TRANSFERRED_EVENT_TYPE) {
    return resolveTransferredAggregate(event, ctx, registry);
  }
  const entityName = event.aggregateType;
  const verb = event.type.split(".").pop();
  const tenantId = event.tenantId;

  // skip: delete/forgotten remove the index entry — reconstruct only makes sense for live
  // created/restored. An update reads the live row, which is gone when soft-deleted.
  if (verb === "deleted" || verb === "forgotten") {
    return [{ kind: "remove", tenantId, entityType: entityName, entityId: event.aggregateId }];
  }

  if (verb !== "created" && verb !== "restored") {
    const changes =
      isPlainObject(event.payload) && isPlainObject(event.payload["changes"])
        ? event.payload["changes"]
        : undefined;
    if (changes !== undefined && !updateTouchesSearchDocument(entityName, changes, registry)) {
      return [];
    }
  }

  const op =
    verb === "created" || verb === "restored"
      ? await indexOperationFromState(
          entityName,
          event.aggregateId,
          tenantId,
          reconstructStateForSearch(event.payload, verb),
          ctx,
          registry,
        )
      : await indexOperationFromProjectionRow(
          entityName,
          event.aggregateId,
          tenantId,
          ctx,
          registry,
        );
  return op ? [op] : [];
}

// Extensions can contribute arbitrary data, so they always reindex. Embedded entries are named
// `parent_sub`, hence the prefix comparison in both directions.
function updateTouchesSearchDocument(
  entityName: string,
  changes: Readonly<Record<string, unknown>>,
  registry: Registry,
): boolean {
  if (registry.getSearchPayloadExtensions(entityName).length > 0) return true;
  const searchable = registry.getSearchableFields(entityName);
  return Object.keys(changes).some((key) =>
    searchable.some(
      (field) => field === key || field.startsWith(`${key}_`) || key.startsWith(`${field}_`),
    ),
  );
}

async function applySearchOperation(
  searchAdapter: SearchAdapter,
  op: SearchOperation,
): Promise<void> {
  if (op.kind === "index") {
    await searchAdapter.index(op.tenantId, op.doc);
  } else {
    await searchAdapter.remove(op.tenantId, op.entityType, op.entityId);
  }
}

// Collapse key for one search op — same (tenant, entity) target as the old
// per-event index()/remove() calls addressed, index and remove share the
// key so a later op in the same turn always overwrites an earlier one
// (update-then-delete ⇒ remove wins, delete-then-restore ⇒ index wins).
function searchOperationKey(op: SearchOperation): string {
  const entityType = op.kind === "index" ? op.doc.entityType : op.entityType;
  const entityId = op.kind === "index" ? op.doc.entityId : op.entityId;
  return `${op.tenantId}\u0000${entityType}\u0000${String(entityId)}`;
}

type SourcedSearchOperation = {
  readonly op: SearchOperation;
  readonly sourceEventId: string;
  readonly sourceVersion: number;
  readonly sourceCreatedAt: Temporal.Instant;
};

// An op the index accepted, with the identity of the event it came from.
export type IndexedSearchOperation = {
  readonly entityType: string;
  readonly entityId: EntityId;
  readonly version: number;
  readonly createdAt: Temporal.Instant;
};

function toIndexedSearchOperation(sourced: SourcedSearchOperation): IndexedSearchOperation {
  const { op } = sourced;
  return {
    entityType: op.kind === "index" ? op.doc.entityType : op.entityType,
    entityId: op.kind === "index" ? op.doc.entityId : op.entityId,
    version: sourced.sourceVersion,
    createdAt: sourced.sourceCreatedAt,
  };
}

type TenantSearchBucket = {
  toIndex: SearchDocument[];
  toRemove: { entityType: string; entityId: EntityId }[];
  // The collapsed ops in ascending order of the event each one came from.
  sourcedOps: SourcedSearchOperation[];
};

type SearchOperationsByTenant = Map<TenantId, TenantSearchBucket>;

type ResolvedSearchOperations = {
  readonly perTenant: SearchOperationsByTenant;
  // Events whose op could not be resolved, per owning tenant; they are held, not thrown, so one
  // tenant's failing read cannot push the whole turn into the per-event path that has no hold.
  readonly unresolved: Map<TenantId, HeldTenantOperations>;
};

// Resolves every event's op sequentially (the named-event path does DB
// reads, so resolving in parallel would fan out uncapped concurrent
// queries for one turn) and collapses to the last op per
// (tenantId, entityType, entityId) — update-then-delete ⇒ remove wins,
// delete-then-restore ⇒ index wins.
async function resolveSearchOperationsByTenant(
  events: readonly StoredEvent[],
  ctx: AppContext,
  registry: Registry,
): Promise<ResolvedSearchOperations> {
  const byKey = new Map<string, SourcedSearchOperation>();
  const unresolved = new Map<TenantId, HeldTenantOperations>();
  for (const event of events) {
    let ops: readonly SearchOperation[];
    try {
      ops = await resolveSearchOperation(event, ctx, registry);
    } catch (error) {
      const previous = unresolved.get(event.tenantId);
      unresolved.set(event.tenantId, {
        eventIds: [...(previous?.eventIds ?? []), event.id],
        error: previous?.error ?? error,
      });
      continue;
    }
    for (const op of ops) {
      const key = searchOperationKey(op);
      // Re-insert so the map order follows the winning event: per-tenant ops stay in event order.
      byKey.delete(key);
      byKey.set(key, {
        op,
        sourceEventId: event.id,
        sourceVersion: event.version,
        sourceCreatedAt: event.createdAt,
      });
    }
  }

  const perTenant: SearchOperationsByTenant = new Map();
  for (const sourced of byKey.values()) {
    const op = sourced.op;
    let bucket = perTenant.get(op.tenantId);
    if (!bucket) {
      bucket = { toIndex: [], toRemove: [], sourcedOps: [] };
      perTenant.set(op.tenantId, bucket);
    }
    bucket.sourcedOps.push(sourced);
    if (op.kind === "index") bucket.toIndex.push(op.doc);
    else bucket.toRemove.push({ entityType: op.entityType, entityId: op.entityId });
  }
  return { perTenant, unresolved };
}

// Flushes one tenant's collapsed ops — indexBatch/removeBatch when the
// adapter implements them, otherwise falls back to looping the single-doc
// methods for that group. Keys were already made disjoint by the collapse
// in resolveSearchOperationsByTenant, so index-vs-remove order here
// doesn't matter.
async function flushSearchOperationsForTenant(
  searchAdapter: SearchAdapter,
  tenantId: TenantId,
  bucket: TenantSearchBucket,
): Promise<void> {
  if (bucket.toIndex.length > 0) {
    if (searchAdapter.indexBatch) {
      await searchAdapter.indexBatch(tenantId, bucket.toIndex);
    } else {
      for (const doc of bucket.toIndex) await searchAdapter.index(tenantId, doc);
    }
  }
  if (bucket.toRemove.length > 0) {
    if (searchAdapter.removeBatch) {
      await searchAdapter.removeBatch(tenantId, bucket.toRemove);
    } else {
      for (const item of bucket.toRemove) {
        await searchAdapter.remove(tenantId, item.entityType, item.entityId);
      }
    }
  }
}

type HeldTenantOperations = { readonly eventIds: readonly string[]; readonly error: unknown };

// A failed tenant batch is replayed op by op. After the collapse every op targets another
// entity, so only the ops that fail are held and the rest land, removes included; the first
// held event is the earliest failing one, which skipPoisonEvent's lastFailedEventId names.
async function flushTenantHoldingFailedOperations(
  searchAdapter: SearchAdapter,
  tenantId: TenantId,
  bucket: TenantSearchBucket,
): Promise<HeldTenantOperations | null> {
  try {
    await flushSearchOperationsForTenant(searchAdapter, tenantId, bucket);
    return null;
  } catch (batchError) {
    // skip: a single op would only repeat the request that just failed.
    if (bucket.sourcedOps.length === 1) {
      return { eventIds: bucket.sourcedOps.map((s) => s.sourceEventId), error: batchError };
    }
  }
  const heldEventIds: string[] = [];
  let firstError: unknown;
  for (const sourced of bucket.sourcedOps) {
    try {
      await applySearchOperation(searchAdapter, sourced.op);
    } catch (error) {
      if (heldEventIds.length === 0) firstError = error;
      heldEventIds.push(sourced.sourceEventId);
    }
  }
  return heldEventIds.length === 0 ? null : { eventIds: heldEventIds, error: firstError };
}

// Spacing for a tenant whose index keeps rejecting writes: its held events come back on every
// dispatcher turn, but Meilisearch is only asked again once the delay has passed.
const TENANT_RETRY_BASE_DELAY_MS = 1_000;
const TENANT_RETRY_MAX_DELAY_MS = 60_000;
// Ten failures span about four minutes of backoff: enough for Meilisearch to restart, short
// enough that a broken index or a poison document reaches ops as an error.
const TENANT_HOLD_ESCALATION_FAILURES = 10;
// Tenant flushes only talk to Meilisearch, never to the DB, so they do not draw on the pool the
// turn slots protect; the cap keeps one turn from flooding Meilisearch with parallel requests.
const SEARCH_TENANT_FLUSH_CONCURRENCY = 8;

type TenantRetryState = {
  readonly consecutiveFailures: number;
  readonly retryAtMs: number;
  readonly reason: string;
};

export type SearchEventConsumerOptions = {
  readonly now?: () => number;
  // Called after the index accepted ops, so a client can refetch a search list that would
  // otherwise read the index before the write landed. A throw is logged and never holds events.
  readonly onIndexed?: (
    tenantId: TenantId,
    ops: readonly IndexedSearchOperation[],
  ) => Promise<void> | void;
};

export function createSearchEventConsumer(
  searchAdapter: SearchAdapter,
  registry: Registry,
  options: SearchEventConsumerOptions = {},
): EventConsumer {
  const now = options.now ?? Date.now;
  const { onIndexed } = options;
  // Process memory only: after a restart a held tenant is simply retried at once.
  const tenantRetries = new Map<TenantId, TenantRetryState>();

  function recordTenantFailure(tenantId: TenantId, held: HeldTenantOperations): string {
    const previous = tenantRetries.get(tenantId);
    const consecutiveFailures = (previous?.consecutiveFailures ?? 0) + 1;
    const delayMs = Math.min(
      TENANT_RETRY_BASE_DELAY_MS * 2 ** (consecutiveFailures - 1),
      TENANT_RETRY_MAX_DELAY_MS,
    );
    const message = held.error instanceof Error ? held.error.message : String(held.error);
    const reason =
      consecutiveFailures >= TENANT_HOLD_ESCALATION_FAILURES
        ? `search index of tenant ${tenantId} rejected writes ${consecutiveFailures} times in a row, event ${held.eventIds[0]} stays held until the index is fixed or the event is skipped with skipPoisonEvent: ${message}`
        : `search index of tenant ${tenantId} rejected the write, held for retry: ${message}`;
    tenantRetries.set(tenantId, { consecutiveFailures, retryAtMs: now() + delayMs, reason });
    if (!previous) log.warn(reason);
    if (consecutiveFailures === TENANT_HOLD_ESCALATION_FAILURES) log.error(reason);
    return reason;
  }

  async function announceIndexed(
    tenantId: TenantId,
    ops: readonly IndexedSearchOperation[],
  ): Promise<void> {
    // skip: nobody listens, or nothing landed
    if (!onIndexed || ops.length === 0) return;
    try {
      await onIndexed(tenantId, ops);
    } catch (error) {
      log.warn(`search index signal of tenant ${tenantId} failed`, { err: error });
    }
  }

  return {
    name: SEARCH_CONSUMER_NAME,
    // ponytail: count-based maxAttempts, not real backoff — retries hammer
    // the search adapter every pollIntervalMs during an outage instead of
    // spacing out. 1200 attempts * 100ms default poll ~= 2min budget for a
    // still-provisioning Meilisearch to come up at boot (was 10 = ~1s,
    // killing the consumer near-instantly). Upgrade path: time-based
    // dead-lettering in event-dispatcher-delivery.ts if 2min isn't enough.
    errorPolicy: { maxAttempts: 1200 },
    handler: async (event, ctx) => {
      const landedByTenant = new Map<TenantId, IndexedSearchOperation[]>();
      for (const op of await resolveSearchOperation(event, ctx, registry)) {
        await applySearchOperation(searchAdapter, op);
        const landed = landedByTenant.get(op.tenantId) ?? [];
        landed.push(
          toIndexedSearchOperation({
            op,
            sourceEventId: event.id,
            sourceVersion: event.version,
            sourceCreatedAt: event.createdAt,
          }),
        );
        landedByTenant.set(op.tenantId, landed);
      }
      for (const [tenantId, landed] of landedByTenant) await announceIndexed(tenantId, landed);
    },
    // One tenant's failing index must not stall the others: its failing ops are held for a later
    // turn, and while it backs off all of its ops wait, so per-entity order survives.
    batchHandler: async (events, ctx, turn) => {
      const { perTenant, unresolved } = await resolveSearchOperationsByTenant(
        events,
        ctx,
        registry,
      );
      const tenantIds = [...new Set<TenantId>([...perTenant.keys(), ...unresolved.keys()])];
      // Each tenant waits for its own Meilisearch tasks; serially that adds up to seconds for a
      // batch spanning many tenants. A tenant's ops still run in order inside its own flush.
      // An unexpected throw must not reject while sibling flushes still run: they would call
      // holdForRetry on a turn the dispatcher already ended. Collect, let all finish, then rethrow.
      const unexpectedFailures: unknown[] = [];
      await mapWithConcurrency(tenantIds, SEARCH_TENANT_FLUSH_CONCURRENCY, async (tenantId) => {
        try {
          const bucket = perTenant.get(tenantId);
          const unresolvedOps = unresolved.get(tenantId);
          const retry = tenantRetries.get(tenantId);
          if (retry && retry.retryAtMs > now()) {
            turn.holdForRetry(
              [
                ...(bucket?.sourcedOps.map((s) => s.sourceEventId) ?? []),
                ...(unresolvedOps?.eventIds ?? []),
              ],
              retry.reason,
              { stillBackingOff: true },
            );
            return;
          }
          // An unresolved event may carry an earlier op for an entity a later resolved op targets
          // (update fails, delete resolves); writing the later op now would let the retry resurrect it.
          let held: HeldTenantOperations | null = null;
          if (unresolvedOps) {
            held = {
              eventIds: [
                ...unresolvedOps.eventIds,
                ...(bucket?.sourcedOps.map((s) => s.sourceEventId) ?? []),
              ],
              error: unresolvedOps.error,
            };
          } else if (bucket) {
            held = await flushTenantHoldingFailedOperations(searchAdapter, tenantId, bucket);
            const heldEventIds = new Set(held?.eventIds);
            await announceIndexed(
              tenantId,
              bucket.sourcedOps
                .filter((sourced) => !heldEventIds.has(sourced.sourceEventId))
                .map(toIndexedSearchOperation),
            );
          }
          if (held) {
            turn.holdForRetry(held.eventIds, recordTenantFailure(tenantId, held));
            return;
          }
          if (retry) {
            tenantRetries.delete(tenantId);
            log.info(`search index of tenant ${tenantId} accepts writes again`);
          }
        } catch (e) {
          // Only the first failure is rethrown; later ones would vanish without a trace.
          if (unexpectedFailures.length > 0) {
            log.error(`search index flush of tenant ${tenantId} failed unexpectedly`, { err: e });
          }
          unexpectedFailures.push(e);
        }
      });
      const [firstFailure] = unexpectedFailures;
      if (unexpectedFailures.length > 0) throw firstFailure;
    },
  };
}

function consumerTenantDb(
  ctx: AppContext,
  tenantId: TenantId,
  entityName: string,
  entityId: EntityId,
): TenantDb {
  // @cast-boundary engine-bridge — consumer ctx.db is always the outer
  // DbConnection: event-dispatcher creation is gated on it being set
  // (api/server.ts), never a HandlerContext's already-tenant-scoped TenantDb.
  const baseDb = ctx.db as DbConnection | undefined;
  // undefined must keep meaning "no live row" (the caller removes the index
  // entry), so a missing db fails the event for retry instead.
  if (!baseDb) {
    throw new InternalError({
      message: `search consumer: no db on the consumer context — cannot read the live row of "${entityName}" ${entityId}`,
    });
  }
  return createTenantDb({ db: baseDb, tenantId });
}

// Reads the live projection row, tenant-
// scoped through createTenantDb the same way MultiStreamProjection appliers
// scope their apply()-writes (see api/server.ts), on the table the registry
// actually booted (entityTableFromRegistry) rather than one freshly derived
// from the entity definition alone. undefined means "no live row" — a hard
// delete or a soft-delete — which the caller treats as a remove.
async function readLiveProjectionRow(
  ctx: AppContext,
  registry: Registry,
  entityName: string,
  entity: EntityDefinition,
  tenantId: TenantId,
  entityId: EntityId,
): Promise<Record<string, unknown> | undefined> {
  const tenantDb = consumerTenantDb(ctx, tenantId, entityName, entityId);
  const table = entityTableFromRegistry(registry, entityName, entity);
  const where: Record<string, unknown> = { id: entityId };
  if (entity.softDelete && table["isDeleted"]) {
    where["isDeleted"] = false;
  }
  const row = await tenantDb.fetchOne(table, where);
  if (!row) return undefined;
  const state = rehydrateCompoundTypes(row, entity);
  // The event payload never carries sensitive fields; extensions must not see them via the row either.
  for (const [name, field] of Object.entries(entity.fields)) {
    if ("sensitive" in field && field.sensitive === true) delete state[name];
  }
  return state;
}

// Subject-annotated searchable fields are ciphertext in the event
// payload; decrypt into the derived index only. No KMS → omit ciphertext
// values rather than indexing blobs.
export async function decryptSearchableSubjectFields(
  entityName: string,
  state: Record<string, unknown>,
  registry: Registry,
): Promise<Record<string, unknown>> {
  const entity = registry.getEntity(entityName);
  if (!entity) return state;
  const fields = collectSearchableSubjectFields(entity);
  if (fields.length === 0) return state;
  const kms = configuredPiiSubjectKms();
  if (!kms) {
    const out = { ...state };
    for (const name of fields) {
      if (isPiiCiphertext(out[name])) delete out[name];
    }
    return out;
  }
  try {
    return await decryptPiiFieldValues(state, fields, kms, {
      requestId: "system:consumer:search",
    });
  } catch (err) {
    log.warn(
      `decryptSearchableSubjectFields failed for "${entityName}" — ` +
        `dropping ciphertext fields for this document instead of wedging the consumer.`,
      { err },
    );
    const out = { ...state };
    for (const name of fields) {
      if (isPiiCiphertext(out[name])) delete out[name];
    }
    return out;
  }
}

export function hasErasedSearchableSubjectField(
  entityName: string,
  state: Record<string, unknown>,
  registry: Registry,
): boolean {
  const entity = registry.getEntity(entityName);
  if (!entity) return false;
  return collectSearchableSubjectFields(entity).some((name) => state[name] === PII_ERASED_SENTINEL);
}

// Rebuild the entity-state a search index needs from the event payload alone: created carries
// the entity, restored carries the whole row as `previous`.
function reconstructStateForSearch(
  payload: Record<string, unknown>,
  verb: "created" | "restored",
): Record<string, unknown> {
  if (verb === "created") {
    // Sensitive fields are already stripped by event-store-executor.
    return payload;
  }
  // restore copies the field-values at delete time back verbatim.
  return (payload["previous"] as Record<string, unknown> | undefined) ?? {}; // @cast-boundary engine-payload
}

// buildSearchDocument runs per save — without dedup a colliding contributor
// key would spam one warn line per write on the hotpath. Scoped per registry
// (not module-global) so each app/test instance dedups independently: a
// process-wide Set would silence the warning for every later registry once any
// registry hit a given collision, and would leak dedup-state across tests.
const warnedKeyCollisionsByRegistry = new WeakMap<Registry, Set<string>>();
function warnOncePerKeyCollision(
  registry: Registry,
  entityName: string,
  key: string,
  isBaseField: boolean,
): void {
  let warned = warnedKeyCollisionsByRegistry.get(registry);
  if (!warned) {
    warned = new Set<string>();
    warnedKeyCollisionsByRegistry.set(registry, warned);
  }
  const dedupKey = `${entityName}:${key}`;
  // skip: already warned for this entity:key collision — dedup the hotpath
  if (warned.has(dedupKey)) return;
  warned.add(dedupKey);
  const collidesWith = isBaseField ? `base field "${key}"` : `earlier contributor key "${key}"`;
  log.warn(
    `searchPayloadExtension on "${entityName}" tried to overwrite ` +
      `${collidesWith} — keeping the first value. Rename the contributor key.`,
  );
}

// Build a SearchDocument from raw field-state. Parallel to the old
// buildSearchDocument that took a SaveContext — same selector logic, just
// a different input shape.
export async function buildSearchDocument(
  entityName: string,
  entityId: EntityId,
  state: Record<string, unknown>,
  registry: Registry,
  db: TenantDb,
): Promise<SearchDocument | null> {
  const entity = registry.getEntity(entityName);
  if (!entity) return null;

  const searchableFields = registry.getSearchableFields(entityName);
  const extensions = registry.getSearchPayloadExtensions(entityName);
  // Skip guard: no indexable payload and no extensions means there is no doc.
  // Extensions can populate the index without searchable base fields
  // (for example, customFields-only indexing), so both must be checked.
  if (searchableFields.length === 0 && extensions.length === 0) return null;

  const embeddedFields = new Set<string>();
  for (const [fname, fdef] of Object.entries(entity.fields)) {
    if (fdef.type === "embedded") embeddedFields.add(fname);
  }

  const fields: Record<string, unknown> = {};
  for (const f of searchableFields) {
    const underscoreIdx = f.indexOf("_");
    if (underscoreIdx > 0) {
      const parentKey = f.slice(0, underscoreIdx);
      if (embeddedFields.has(parentKey)) {
        const subKey = f.slice(underscoreIdx + 1);
        const parent = state[parentKey];
        // A list-embedded parent contributes one indexed value per row —
        // Meilisearch indexes a string array as a searchable multi-value.
        if (Array.isArray(parent)) {
          const values = parent
            .filter((row): row is DbRow => Boolean(row) && typeof row === "object")
            .map((row) => row[subKey])
            .filter((value) => value !== undefined);
          if (values.length > 0) fields[f] = values;
        } else if (parent && typeof parent === "object") {
          const value = (parent as DbRow)[subKey];
          if (value !== undefined) fields[f] = value;
        }
        continue;
      }
    }
    if (state[f] !== undefined) {
      fields[f] = state[f];
    }
  }

  // Search-Payload-Extensions: contributors merge flat fields into the
  // search-doc (customFields-bundle / tags / computed-counts / etc.).
  // Sequential await — extensions are expected sync or sub-millisecond async;
  // sequential keeps the path simple and deterministic.
  //
  // Precedence is base-fields-win: a contributor key that collides with a
  // searchable base field is dropped (not silently merged over the real value)
  // and warned. A jsonb custom-field that happens to share a base field name
  // must not shadow the indexed base field.
  const baseFieldKeys = new Set(Object.keys(fields));
  for (const contribute of extensions) {
    const contributed = await contribute({ entityName, entityId, state, db });
    for (const [key, value] of Object.entries(contributed)) {
      if (Object.hasOwn(fields, key)) {
        warnOncePerKeyCollision(registry, entityName, key, baseFieldKeys.has(key));
        continue;
      }
      fields[key] = value;
    }
  }

  return {
    entityType: entityName,
    entityId,
    weight: entity.searchWeight ?? 1,
    fields,
  };
}

// --- SSE Broadcast (async, via event-dispatcher) ---
//
// The SSE broadcast runs as an async EventConsumer on the event dispatcher,
// not as a synchronous postSave/postDelete hook. Two consequences:
//
// 1. **Signal only.** The frame mirrors the StoredEvent's identity: `type` is
//    event.type ("user.created"), `data` holds id, aggregateType, version and
//    createdAt, never the payload. The tenant channel fans out to every member
//    and to anonymous connections, so field values must not enter the broker
//    or Redis; the client refetches through a query with its own access check.
// 2. **Eventual consistency, not read-after-write.** A frame arrives roughly
//    10 to 100 ms after the HTTP 200 (depends on pollIntervalMs). Clients that
//    must observe their own write poll after writing.
//
// Tests drain deterministically via `await stack.eventDispatcher.runOnce()`,
// or via `drainEventConsumers` for this consumer name specifically.
export const SSE_BROADCAST_CONSUMER_NAME = "system:consumer:sse-broadcast";

// One frame per entity type, naming the newest op, on the tenant channel like the entity frames:
// the wire filter treats it as an entity signal because aggregateType is set.
export function createSearchIndexedPublisher(
  sseBroker: SseBroker,
): NonNullable<SearchEventConsumerOptions["onIndexed"]> {
  return async (tenantId, ops) => {
    const newestByEntityType = new Map<string, IndexedSearchOperation>();
    for (const op of ops) newestByEntityType.set(op.entityType, op);
    for (const op of newestByEntityType.values()) {
      await sseBroker.pushToChannel(tenantChannel(tenantId), {
        type: SEARCH_INDEXED_EVENT_TYPE,
        data: {
          id: op.entityId,
          aggregateType: op.entityType,
          version: op.version,
          createdAt: op.createdAt,
        },
      });
    }
  };
}

// Past this many distinct rows of one entity in a turn, per-row frames stop paying off: one
// frame without id makes the client reload once instead of patching row by row.
export const LIVE_SIGNAL_MAX_IDS = 20;

// Up to this many distinct rows the collapsed frame still names every id, so open lists keep
// their rows and show "n new, n gone" instead of reloading the page. Equals the client's
// MAX_PATCHED_ROWS and the dispatcher's default batchSize; above it the frame names no ids.
export const LIVE_SIGNAL_MAX_BUNDLED_IDS = 200;

export type LiveSignalFrame = {
  readonly tenantId: TenantId;
  readonly type: string;
  readonly data: Record<string, unknown>;
};

// Per tenant and aggregate type the newest event of each aggregate wins. Up to LIVE_SIGNAL_MAX_IDS
// distinct aggregates keep one frame each; more collapse into one frame listing the ids (up to
// LIVE_SIGNAL_MAX_BUNDLED_IDS) or, above that, naming only the type.
export function bundleLiveSignalFrames(events: readonly StoredEvent[]): LiveSignalFrame[] {
  const newestByTenantAndType = new Map<string, Map<string, StoredEvent>>();
  for (const event of events) {
    const key = JSON.stringify([event.tenantId, event.aggregateType]);
    let newestById = newestByTenantAndType.get(key);
    if (newestById === undefined) {
      newestById = new Map();
      newestByTenantAndType.set(key, newestById);
    }
    // Re-insert so the Map stays ordered by each id's newest event.
    newestById.delete(event.aggregateId);
    newestById.set(event.aggregateId, event);
  }
  const frames: LiveSignalFrame[] = [];
  for (const newestById of newestByTenantAndType.values()) {
    const newest = [...newestById.values()];
    const last = newest[newest.length - 1];
    if (last === undefined) continue;
    if (newest.length > LIVE_SIGNAL_MAX_IDS) {
      frames.push({
        tenantId: last.tenantId,
        type: SOURCE_CHANGED_EVENT_TYPE,
        data: {
          ...(newest.length <= LIVE_SIGNAL_MAX_BUNDLED_IDS && {
            ids: newest.map((event) => event.aggregateId),
          }),
          aggregateType: last.aggregateType,
          createdAt: last.createdAt,
        },
      });
      continue;
    }
    for (const event of newest) {
      frames.push({
        tenantId: event.tenantId,
        type: event.type,
        data: {
          id: event.aggregateId,
          aggregateType: event.aggregateType,
          version: event.version,
          createdAt: event.createdAt,
        },
      });
    }
  }
  return frames;
}

export function createSseBroadcastEventConsumer(sseBroker: SseBroker): EventConsumer {
  return {
    name: SSE_BROADCAST_CONSUMER_NAME,
    // Shared delivery: one cursor reads every event exactly once.
    // Fanout to every process's own SSE clients happens below, through
    // sseBroker.pushToChannel — a Redis-backed broker (the default once
    // REDIS_URL is set) republishes across replicas, so every pod's
    // clients still see the event without each pod needing its own cursor.
    delivery: "shared",
    // History is meaningless here — an SSE push for a client that didn't
    // exist yet has no audience to replay it to.
    startFrom: "now",
    handler: async (event) => {
      await sseBroker.pushToChannel(tenantChannel(event.tenantId), {
        type: event.type,
        data: {
          id: event.aggregateId,
          aggregateType: event.aggregateType,
          version: event.version,
          createdAt: event.createdAt,
        },
      });
    },
    // A turn of many events (an import) becomes a handful of frames; a throw falls back to
    // the per-event handler above, so a half-pushed turn is only repeated, never lost.
    batchHandler: async (events) => {
      for (const frame of bundleLiveSignalFrames(events)) {
        await sseBroker.pushToChannel(tenantChannel(frame.tenantId), {
          type: frame.type,
          data: frame.data,
        });
      }
    },
  };
}

// --- Access-Invalidation Consumer (async, via event-dispatcher) ---
//
// This consumer is the last leg: it watches for the two event types that
// can make an already-issued JWT stale mid-stream and pushes an invalidation
// through sseBroker.publishAccessInvalidation, which
// dispatch-stream.ts's subscribeAccessInvalidation listener turns into an
// AccessDeniedError thrown into the open stream.
//
// Event types are literal strings, not imports — this package (framework)
// cannot depend on bundled-features (sessions, tenant own these events),
// mirrors the es-ops-seed precedent (literal QNs, no subpath import).
//
//   "sessions:event:session-revoked" — payload.userId direct (own aggregate,
//     see bundled-features/sessions/session-revoked-event.ts). Fired for
//     self-service revoke, the privileged cross-tenant revoke-all-for-user
//     (SYSTEM_TENANT_ID-anchored DSGVO Art.18 freeze), and the raw
//     sessionRevoker callback (logout / tenant-switch — the only source
//     that also sets payload.streamScope, see readSessionRevokedScope below).
//     fetchPendingEvents has no tenant predicate, so the SYSTEM_TENANT_ID-
//     anchored event reaches this consumer the same as any other — routing
//     is purely on payload.userId, never on event.tenantId.
//   "personal-access-tokens:event:pat-revoked" — payload.userId direct (own
//     aggregate, see bundled-features/personal-access-tokens/pat-revoked-event.ts).
//     Fired by both the self-service revoke handler and
//     revokeAllPatTokensForUser (password-change / MFA-toggle / DSGVO
//     forget-subject). Always scoped to payload.tokenIds — a PAT revoke
//     never touches another credential's stream.
//   "tenant-membership.updated" / "tenant-membership.deleted" — role change
//     or member removal. updated takes userId from payload.changes, else from
//     the live membership row (an update only carries the changed fields, e.g.
//     { roles }); deleted takes it from payload.previous, the row's plaintext columns.
//     tenantMembershipEntity declares no encrypted/PII fields, so userId is
//     plaintext — no KMS decrypt step. update-member-roles writes with
//     streamTenantId = the target tenant, so stream tenant and row tenant are
//     equal and the tenant-scoped read on event.tenantId finds the row.
//
// Over-invalidation (e.g. tenant-membership.updated fired by something
// other than a role change) is fail-safe: the stream closes, the client
// reconnects and re-authorizes. No opt-out/allowlist — global-by-default
// specifically so this can't be silently disabled per handler.
//
// Scope note: entityEventName also emits "tenant-membership.forgotten" (DSGVO
// erasure) and ".restored" — .restored re-grants access so ignoring it is
// correct, .forgotten is not currently produced by any user-data-rights
// pipeline for memberships but would be revocation-relevant if it ever is.
// Out of the stated scope (session-revoke + role/membership change), tracked
// rather than handled speculatively here.
export const ACCESS_INVALIDATION_CONSUMER_NAME = "system:consumer:access-invalidation";

const SESSION_REVOKED_EVENT_TYPE = "sessions:event:session-revoked";
const PAT_REVOKED_EVENT_TYPE = "personal-access-tokens:event:pat-revoked";
// A re-keyed token ends the streams of its old secret like a revoke; same payload shape.
const PAT_REKEYED_EVENT_TYPE = "personal-access-tokens:event:pat-rekeyed";
const TENANT_MEMBERSHIP_UPDATED_EVENT_TYPE = "tenant-membership.updated";
const TENANT_MEMBERSHIP_DELETED_EVENT_TYPE = "tenant-membership.deleted";

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function readUserIdFromChanges(payload: Record<string, unknown>): string | undefined {
  const changes = payload["changes"];
  return isPlainObject(changes) ? nonEmptyString(changes["userId"]) : undefined;
}

function readUserIdFromPreviousSnapshot(payload: Record<string, unknown>): string | undefined {
  const previous = payload["previous"];
  return isPlainObject(previous) ? nonEmptyString(previous["userId"]) : undefined;
}

// session-revoked's scope resolution, in order:
//   1. streamScope === "revoked-sessions" with a non-empty sessionIds array
//      (only the raw sessionRevoker callback sets this) → narrow "sessions"
//      scope, closes exactly those sids.
//   2. Otherwise, a non-empty keptSessionId ("revoke all others") → spares
//      that one sid, same as before streamScope existed.
//   3. Otherwise → userwide. Events appended before streamScope existed have
//      neither field and fall straight through to this same userwide default
//      they always had — a replay is unaffected.
function readSessionRevokedScope(payload: Record<string, unknown>): AccessInvalidationScope {
  if (payload["streamScope"] === "revoked-sessions") {
    const sessionIds = readNonEmptyStringArray(payload["sessionIds"]);
    if (sessionIds) return { kind: "sessions", sessionIds };
  }
  const keptSessionId = payload["keptSessionId"];
  if (typeof keptSessionId === "string" && keptSessionId.length > 0) {
    return { kind: "all-except-session", keptSessionId };
  }
  return { kind: "user" };
}

// pat-revoked is always narrow — a PAT revoke never has a reason to close
// another credential's stream. Malformed tokenIds fail closed to userwide
// rather than silently dropping the invalidation.
function readPatRevokedScope(payload: Record<string, unknown>): AccessInvalidationScope {
  const tokenIds = readNonEmptyStringArray(payload["tokenIds"]);
  return tokenIds ? { kind: "pat-tokens", tokenIds } : { kind: "user" };
}

const ACCESS_INVALIDATION_BACKOFF_INITIAL_MS = 250;
const ACCESS_INVALIDATION_BACKOFF_MAX_MS = 10_000;

// Only the publish can fail because Redis is unreachable. The consumer must keep retrying those
// until Redis is back (dead-lettering would silently stop every later revocation reaching open
// streams), while any other failure keeps the dispatcher's attempt limit so one poison event
// cannot hold back every later revocation for good.
class AccessInvalidationTransportError extends Error {
  constructor(cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause), { cause });
    this.name = "AccessInvalidationTransportError";
  }
}

function isAccessInvalidationTransportError(
  error: unknown,
): error is AccessInvalidationTransportError {
  return error instanceof AccessInvalidationTransportError;
}

// The gate rethrows without touching Redis until the backoff elapsed.
function withTransportBackoff(
  handle: (event: StoredEvent, ctx: AppContext) => Promise<void>,
  now: () => number,
): (event: StoredEvent, ctx: AppContext) => Promise<void> {
  let delayMs = ACCESS_INVALIDATION_BACKOFF_INITIAL_MS;
  let retryNotBefore = 0;
  let transportError: AccessInvalidationTransportError | null = null;
  return async (event, ctx) => {
    if (transportError !== null && now() < retryNotBefore) throw transportError;
    try {
      await handle(event, ctx);
      delayMs = ACCESS_INVALIDATION_BACKOFF_INITIAL_MS;
      transportError = null;
    } catch (err) {
      if (isAccessInvalidationTransportError(err)) {
        transportError = err;
        retryNotBefore = now() + delayMs;
        delayMs = Math.min(delayMs * 2, ACCESS_INVALIDATION_BACKOFF_MAX_MS);
      }
      throw err;
    }
  };
}

export function createAccessInvalidationEventConsumer(
  sseBroker: SseBroker,
  registry: Registry,
  opts: { readonly now?: () => number } = {},
): EventConsumer {
  const now = opts.now ?? Date.now;
  const publish = async (userId: string, scope?: AccessInvalidationScope): Promise<void> => {
    try {
      await sseBroker.publishAccessInvalidation(userId, scope);
    } catch (cause) {
      throw new AccessInvalidationTransportError(cause);
    }
  };
  async function readUserIdFromMembershipRow(
    event: StoredEvent,
    ctx: AppContext,
  ): Promise<string | undefined> {
    const entity = registry.getEntity("tenant-membership");
    if (!entity) return undefined;
    const row = await readLiveProjectionRow(
      ctx,
      registry,
      "tenant-membership",
      entity,
      event.tenantId,
      event.aggregateId,
    );
    return nonEmptyString(row?.["userId"]);
  }

  return {
    name: ACCESS_INVALIDATION_CONSUMER_NAME,
    // Count-based dead-lettering would end after a few seconds of Redis downtime.
    errorPolicy: { isTransientError: isAccessInvalidationTransportError },
    // Shared delivery, same reasoning as SSE broadcast: one
    // cursor reads every event once and calls sseBroker.publishAccessInvalidation
    // below, which a Redis-backed broker republishes to every replica's
    // subscribeAccessInvalidation listeners — no per-instance cursor needed
    // to reach every process's open streams for that user.
    delivery: "shared",
    // A revocation for a session/membership from before this instance
    // existed has nothing to invalidate — replaying it would be a no-op at
    // best and a spurious stream-close at worst.
    startFrom: "now",
    handler: withTransportBackoff(async (event, ctx) => {
      if (event.type === SESSION_REVOKED_EVENT_TYPE) {
        const userId = event.payload["userId"];
        // skip: malformed session-revoked payload — fail open on this one
        // event rather than dead-lettering the whole consumer (halt-on-
        // poison would otherwise permanently stop access-invalidation for
        // every user behind one bad row).
        if (typeof userId !== "string" || userId.length === 0) return;
        await publish(userId, readSessionRevokedScope(event.payload));
      }

      if (event.type === PAT_REVOKED_EVENT_TYPE || event.type === PAT_REKEYED_EVENT_TYPE) {
        const userId = event.payload["userId"];
        // skip: malformed pat-revoked payload — same fail-open reasoning as
        // session-revoked above.
        if (typeof userId !== "string" || userId.length === 0) return;
        await publish(userId, readPatRevokedScope(event.payload));
      }

      if (event.type === TENANT_MEMBERSHIP_UPDATED_EVENT_TYPE) {
        const userId =
          readUserIdFromChanges(event.payload) ?? (await readUserIdFromMembershipRow(event, ctx));
        // skip: neither changes nor the membership row yield a userId — same fail-open
        // reasoning as above.
        if (userId === undefined) return;
        await publish(userId);
      }

      if (event.type === TENANT_MEMBERSHIP_DELETED_EVENT_TYPE) {
        const userId = readUserIdFromPreviousSnapshot(event.payload);
        // skip: previous snapshot missing/malformed userId — same fail-open
        // reasoning as above.
        if (userId === undefined) return;
        await publish(userId);
      }
    }, now),
  };
}

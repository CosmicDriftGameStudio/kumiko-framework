import type { EntityId } from "@cosmicdrift/kumiko-types/identifiers";
import type { AppContext, Registry, TenantId } from "../engine/types/index.ts";
import type { StoredEvent } from "../event-store/index.ts";
import { createFallbackLogger } from "../logging/utils.ts";
import type { SearchAdapter } from "../search/types.ts";
import { mapWithConcurrency } from "../utils/map-with-concurrency.ts";
import type { EventConsumer } from "./event-dispatcher.ts";
import { type SearchOperation, searchOperationsOf } from "./search-operations.ts";
import { createTenantBackoff, type HeldEvents } from "./search-tenant-backoff.ts";

export const SEARCH_CONSUMER_NAME = "system:consumer:search";

// Writes go to Meilisearch only, not to the database; the limit protects Meilisearch.
const TENANTS_AT_ONCE = 8;

const log = createFallbackLogger("kumiko:search");

/** An operation the index accepted, with the event it came from. */
export type IndexedSearchOperation = {
  readonly entityType: string;
  readonly entityId: EntityId;
  readonly version: number;
  readonly createdAt: Temporal.Instant;
};

export type SearchEventConsumerOptions = {
  readonly now?: () => number;
  /** Runs once the index has the change, so clients can reload their search lists. A throw is only logged. */
  readonly onIndexed?: (
    tenantId: TenantId,
    ops: readonly IndexedSearchOperation[],
  ) => Promise<void> | void;
};

type SourcedOperation = { readonly op: SearchOperation; readonly event: StoredEvent };

type TenantWork = {
  /** The newest operation per entity, in the order of their events. */
  readonly sourced: SourcedOperation[];
  unresolved?: HeldEvents;
};

function targetOf(op: SearchOperation): {
  readonly entityType: string;
  readonly entityId: EntityId;
} {
  return op.kind === "index" ? op.doc : op;
}

/** Keeps the search index in step with the event log, some time after the write itself. */
export function createSearchEventConsumer(
  searchAdapter: SearchAdapter,
  registry: Registry,
  { now = Date.now, onIndexed }: SearchEventConsumerOptions = {},
): EventConsumer {
  const backoff = createTenantBackoff(now);

  async function announce(tenantId: TenantId, written: readonly SourcedOperation[]): Promise<void> {
    // skip: nobody listens, or nothing was written
    if (!onIndexed || written.length === 0) return;
    const indexed = written.map(({ op, event: { version, createdAt } }) => {
      const { entityType, entityId } = targetOf(op);
      return { entityType, entityId, version, createdAt };
    });
    try {
      await onIndexed(tenantId, indexed);
    } catch (error) {
      log.warn(`search index signal of tenant ${tenantId} failed`, { err: error });
    }
  }

  async function writeTenant(
    tenantId: TenantId,
    { sourced, unresolved }: TenantWork,
  ): Promise<HeldEvents | undefined> {
    if (unresolved) {
      // The unresolved event may be older than an operation on the same entity. Writing the newer one
      // now would let the retry undo it, e.g. bring a deleted entity back.
      const eventIds = [...unresolved.eventIds, ...eventIdsOf(sourced)];
      return { eventIds, error: unresolved.error };
    }
    const held = await writeHoldingFailures(searchAdapter, tenantId, sourced);
    const heldIds = new Set(held?.eventIds);
    await announce(
      tenantId,
      sourced.filter(({ event }) => !heldIds.has(event.id)),
    );
    return held;
  }

  return {
    name: SEARCH_CONSUMER_NAME,
    // ponytail: counts attempts instead of spacing them out; 1200 at the default poll interval give a
    // starting Meilisearch about two minutes. Time-based dead-lettering in event-dispatcher-delivery.ts
    // is the way up if that is not enough.
    errorPolicy: { maxAttempts: 1200 },
    handler: async (event, ctx) => {
      const ops = await searchOperationsOf(event, ctx, registry);
      for (const op of ops) await writeOperation(searchAdapter, op);
      for (const [tenantId, written] of Map.groupBy(ops, (op) => op.tenantId)) {
        await announce(
          tenantId,
          written.map((op) => ({ op, event })),
        );
      }
    },
    // One tenant's broken index must not stop the others: its events are held for a later turn, all of
    // them while it waits, so the order per entity survives.
    batchHandler: async (events, ctx, turn) => {
      const workByTenant = await workOfTurn(events, ctx, registry);
      const failures: unknown[] = [];
      await mapWithConcurrency([...workByTenant], TENANTS_AT_ONCE, async ([tenantId, work]) => {
        try {
          const waitReason = backoff.waitReason(tenantId);
          if (waitReason !== undefined) {
            const eventIds = [...eventIdsOf(work.sourced), ...(work.unresolved?.eventIds ?? [])];
            turn.holdForRetry(eventIds, waitReason, { stillBackingOff: true });
            return;
          }
          const held = await writeTenant(tenantId, work);
          if (held) turn.holdForRetry(held.eventIds, backoff.recordFailure(tenantId, held));
          else backoff.recordSuccess(tenantId);
        } catch (error) {
          // Rethrown below, once no other tenant can call holdForRetry on a turn that has ended.
          // Only the first one is, so the others are logged here.
          if (failures.length > 0) {
            log.error(`search index flush of tenant ${tenantId} failed unexpectedly`, {
              err: error,
            });
          }
          failures.push(error);
        }
      });
      if (failures.length > 0) throw failures[0];
    },
  };
}

function eventIdsOf(sourced: readonly SourcedOperation[]): readonly string[] {
  return sourced.map(({ event }) => event.id);
}

/** Only the newest operation per entity counts: updated and then deleted ends as deleted. */
async function workOfTurn(
  events: readonly StoredEvent[],
  ctx: AppContext,
  registry: Registry,
): Promise<ReadonlyMap<TenantId, TenantWork>> {
  const newestPerEntity = new Map<string, SourcedOperation>();
  const workByTenant = new Map<TenantId, TenantWork>();
  const workOf = (tenantId: TenantId): TenantWork =>
    workByTenant.getOrInsertComputed(tenantId, () => ({ sourced: [] }));

  // One after the other: some events read the database, and a large turn would flood it.
  for (const event of events) {
    try {
      for (const op of await searchOperationsOf(event, ctx, registry)) {
        const { entityType, entityId } = targetOf(op);
        const key = JSON.stringify([op.tenantId, entityType, String(entityId)]);
        // Removed first, so the map stays in the order of the newest events.
        newestPerEntity.delete(key);
        newestPerEntity.set(key, { op, event });
      }
    } catch (error) {
      const work = workOf(event.tenantId);
      const { eventIds, error: firstError } = work.unresolved ?? { eventIds: [], error };
      work.unresolved = { eventIds: [...eventIds, event.id], error: firstError };
    }
  }
  for (const sourced of newestPerEntity.values()) workOf(sourced.op.tenantId).sourced.push(sourced);
  return workByTenant;
}

/** Writes everything at once; when that fails, one by one, so only the operations that really fail are held. */
async function writeHoldingFailures(
  searchAdapter: SearchAdapter,
  tenantId: TenantId,
  sourced: readonly SourcedOperation[],
): Promise<HeldEvents | undefined> {
  try {
    await writeBatch(
      searchAdapter,
      tenantId,
      sourced.map(({ op }) => op),
    );
    return undefined;
  } catch (error) {
    // A single operation would only repeat the request that has just failed.
    if (sourced.length === 1) return { eventIds: eventIdsOf(sourced), error };
  }
  const failed: { readonly eventId: string; readonly error: unknown }[] = [];
  for (const { op, event } of sourced) {
    try {
      await writeOperation(searchAdapter, op);
    } catch (error) {
      failed.push({ eventId: event.id, error });
    }
  }
  const [first] = failed;
  return first && { eventIds: failed.map(({ eventId }) => eventId), error: first.error };
}

async function writeBatch(
  searchAdapter: SearchAdapter,
  tenantId: TenantId,
  ops: readonly SearchOperation[],
): Promise<void> {
  const toIndex = ops.filter((op) => op.kind === "index");
  const toRemove = ops.filter((op) => op.kind === "remove");
  if (searchAdapter.indexBatch && toIndex.length > 0) {
    await searchAdapter.indexBatch(
      tenantId,
      toIndex.map(({ doc }) => doc),
    );
  } else {
    for (const op of toIndex) await writeOperation(searchAdapter, op);
  }
  if (searchAdapter.removeBatch && toRemove.length > 0) {
    await searchAdapter.removeBatch(
      tenantId,
      toRemove.map(({ entityType, entityId }) => ({ entityType, entityId })),
    );
  } else {
    for (const op of toRemove) await writeOperation(searchAdapter, op);
  }
}

async function writeOperation(searchAdapter: SearchAdapter, op: SearchOperation): Promise<void> {
  if (op.kind === "index") await searchAdapter.index(op.tenantId, op.doc);
  else await searchAdapter.remove(op.tenantId, op.entityType, op.entityId);
}

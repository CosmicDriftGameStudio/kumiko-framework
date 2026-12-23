import {
  SEARCH_INDEXED_EVENT_TYPE,
  SOURCE_CHANGED_EVENT_TYPE,
} from "@cosmicdrift/kumiko-types/search-indexed-event-type";
import type { SseBroker } from "../api/sse-broker.ts";
import { tenantChannel } from "../engine/constants.ts";
import type { TenantId } from "../engine/types/index.ts";
import type { StoredEvent } from "../event-store/index.ts";
import type { EventConsumer } from "./event-dispatcher.ts";
import type { SearchEventConsumerOptions } from "./search-consumer.ts";

export const SSE_BROADCAST_CONSUMER_NAME = "system:consumer:sse-broadcast";

/** Up to this many changed rows of one entity get a signal each; more are told in a single one. */
export const LIVE_SIGNAL_MAX_IDS = 20;

/**
 * Up to this many rows the single signal still names them, so open lists show "n new, n gone" instead of
 * reloading. Matches the client's MAX_PATCHED_ROWS and the dispatcher's default batchSize.
 */
export const LIVE_SIGNAL_MAX_BUNDLED_IDS = 200;

// Never holds field values: everyone in the tenant receives it, anonymous visitors included. The client
// loads the data itself, through a query that checks access.
export type LiveSignalFrame = {
  readonly tenantId: TenantId;
  readonly type: string;
  readonly data: Record<string, unknown>;
};

function frameOf(event: StoredEvent): LiveSignalFrame {
  const { tenantId, type, aggregateId: id, aggregateType, version, createdAt } = event;
  return { tenantId, type, data: { id, aggregateType, version, createdAt } };
}

/** One signal per changed row, or one for all of them when an import changes many rows of an entity. */
export function bundleLiveSignalFrames(events: readonly StoredEvent[]): LiveSignalFrame[] {
  const byEntityType = Map.groupBy(events, ({ tenantId, aggregateType }) =>
    JSON.stringify([tenantId, aggregateType]),
  );
  return [...byEntityType.values()].flatMap((eventsOfType) => {
    const newest = newestPerAggregate(eventsOfType);
    const last = newest.at(-1);
    if (!last || newest.length <= LIVE_SIGNAL_MAX_IDS) return newest.map(frameOf);
    const { tenantId, aggregateType, createdAt } = last;
    const ids = newest.map(({ aggregateId }) => aggregateId);
    const namesRows = ids.length <= LIVE_SIGNAL_MAX_BUNDLED_IDS;
    return [
      {
        tenantId,
        type: SOURCE_CHANGED_EVENT_TYPE,
        data: { ...(namesRows && { ids }), aggregateType, createdAt },
      },
    ];
  });
}

function newestPerAggregate(events: readonly StoredEvent[]): readonly StoredEvent[] {
  const newest = new Map<string, StoredEvent>();
  for (const event of events) {
    // Removed first, so the map stays in the order of the newest events.
    newest.delete(event.aggregateId);
    newest.set(event.aggregateId, event);
  }
  return [...newest.values()];
}

/** Tells every open client of a tenant what has just changed. */
export function createSseBroadcastEventConsumer(sseBroker: SseBroker): EventConsumer {
  const push = ({ tenantId, type, data }: LiveSignalFrame): Promise<void> | void =>
    sseBroker.pushToChannel(tenantChannel(tenantId), { type, data });
  return {
    name: SSE_BROADCAST_CONSUMER_NAME,
    // One process reads the event; the broker passes the signal on to the clients of all others.
    delivery: "shared",
    // Nobody was listening to what happened earlier.
    startFrom: "now",
    handler: async (event) => {
      await push(frameOf(event));
    },
    // A throw falls back to the handler above, so a half-sent turn is repeated and never lost.
    batchHandler: async (events) => {
      for (const frame of bundleLiveSignalFrames(events)) await push(frame);
    },
  };
}

/** Tells the clients that the search index has the change; one signal per entity type is enough. */
export function createSearchIndexedPublisher(
  sseBroker: SseBroker,
): NonNullable<SearchEventConsumerOptions["onIndexed"]> {
  return async (tenantId, ops) => {
    const newestPerType = new Map(ops.map((op) => [op.entityType, op]));
    for (const {
      entityId: id,
      entityType: aggregateType,
      version,
      createdAt,
    } of newestPerType.values()) {
      await sseBroker.pushToChannel(tenantChannel(tenantId), {
        type: SEARCH_INDEXED_EVENT_TYPE,
        data: { id, aggregateType, version, createdAt },
      });
    }
  };
}

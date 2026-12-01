import { useMemo } from "react";
import { useAppFeatures } from "../app/app-features-context.tsx";
import type { FeatureSchema } from "../app/feature-schema.ts";
import { toKebab } from "../app/qn.ts";
import { isRecord } from "../headless/is-record.ts";
import {
  type LiveEvent,
  type LiveEventSubscriber,
  SEARCH_INDEXED_EVENT_TYPE,
} from "../sse/live-events.tsx";

export function payloadHasSearchTerm(payload: unknown): boolean {
  if (!isRecord(payload)) return false;
  const { search } = payload;
  return typeof search === "string" && search.trim().length > 0;
}

// Entity of a standard `<feature>:query:<entity>:<verb>` type; undefined for
// non-conforming types so live mode skips them instead of subscribing to a
// channel no event will ever match.
export function entityFromQueryType(type: string): string | undefined {
  const parts = type.split(":");
  if (parts.length !== 4) return undefined;
  if (parts[1] !== "query") return undefined;
  return parts[2];
}

// The server signals both the r.entity() name and its kebab-case form (executors
// may write under either), so the client listens on both.
export function liveEntitiesForQuery(
  type: string,
  features: readonly FeatureSchema[],
): readonly string[] {
  const names = new Set<string>();
  const nameSegment = entityFromQueryType(type);
  if (nameSegment !== undefined) names.add(nameSegment);
  for (const feature of features) {
    for (const entity of feature.queryLiveEntities?.[type] ?? []) names.add(entity);
  }
  const subscribed = new Set<string>();
  for (const name of names) {
    subscribed.add(name);
    subscribed.add(toKebab(name));
  }
  return [...subscribed].sort();
}

export function useLiveEntitiesForQuery(type: string): readonly string[] {
  const features = useAppFeatures();
  const featuresKey = useMemo(
    () => liveEntitiesForQuery(type, features).join("\n"),
    [type, features],
  );
  return useMemo(() => (featuresKey === "" ? [] : featuresKey.split("\n")), [featuresKey]);
}

export type SubscribeToEntitiesOptions = {
  // The index-commit signal only matters to queries that read the index.
  readonly includeSearchIndexed?: boolean;
};

export function subscribeToEntities(
  subscribe: LiveEventSubscriber,
  entities: readonly string[],
  listener: (event: LiveEvent) => void,
  options: SubscribeToEntitiesOptions = {},
): () => void {
  const { includeSearchIndexed = false } = options;
  const filtered = (event: LiveEvent): void => {
    // skip: the query does not read the search index
    if (!includeSearchIndexed && event.data.eventType === SEARCH_INDEXED_EVENT_TYPE) return;
    listener(event);
  };
  const unsubscribers = entities.map((entity) => subscribe(entity, filtered));
  return () => {
    for (const unsubscribe of unsubscribers) unsubscribe();
  };
}

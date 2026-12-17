import { compareByCodepoint } from "@cosmicdrift/kumiko-types/compare-by-codepoint";
import { useMemo } from "react";
import { useAppFeatures } from "../app/app-features-context.tsx";
import type { FeatureSchema } from "../app/feature-schema.ts";
import { toKebab } from "../app/qn.ts";
import { isProductionBuild, rendererWarn } from "../dev-console.ts";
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
  return [...subscribed].sort(compareByCodepoint);
}

export function useLiveEntitiesForQuery(type: string): readonly string[] {
  const features = useAppFeatures();
  const featuresKey = useMemo(
    () => liveEntitiesForQuery(type, features).join("\n"),
    [type, features],
  );
  return useMemo(() => (featuresKey === "" ? [] : featuresKey.split("\n")), [featuresKey]);
}

/** Plus the entities whose records the rows name (reference columns). */
export function useLiveEntitiesWithLinks(
  type: string,
  linkedEntities: readonly string[] = [],
): readonly string[] {
  const queryEntities = useLiveEntitiesForQuery(type);
  const linkedKey = linkedEntities.join(",");
  return useMemo(
    () =>
      linkedKey === "" ? queryEntities : [...new Set([...queryEntities, ...linkedKey.split(",")])],
    [queryEntities, linkedKey],
  );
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

function entityNamesKnownTo(features: readonly FeatureSchema[]): ReadonlySet<string> {
  const known = new Set<string>();
  const add = (name: string): void => {
    known.add(name);
    known.add(toKebab(name));
  };
  for (const feature of features) {
    for (const name of Object.keys(feature.entities)) add(name);
    for (const names of Object.values(feature.queryLiveEntities ?? {})) names.forEach(add);
  }
  return known;
}

/** Why `live: true` on this query can never fire, or undefined when it can. */
export function deadLiveReason(
  type: string,
  features: readonly FeatureSchema[],
): string | undefined {
  const declared = features.flatMap((feature) => feature.queryLiveEntities?.[type] ?? []);
  if (declared.length > 0) return undefined;
  const entity = entityFromQueryType(type);
  if (entity === undefined) {
    return `"${type}" is not a "feature:query:entity:verb" name and declares no liveEntities, so no event can match it`;
  }
  if (!entityNamesKnownTo(features).has(entity)) {
    return `"${entity}" is neither an entity nor a declared live entity of any feature in the app schema, so no event can match it`;
  }
  return undefined;
}

const warnedDeadLiveTypes = new Set<string>();

export function resetDeadLiveWarnings(): void {
  warnedDeadLiveTypes.clear();
}

/** Development only, once per query type. Silent without an app schema (no AppFeaturesProvider): nothing to judge by. */
export function warnDeadLiveQuery(type: string, features: readonly FeatureSchema[]): void {
  if (isProductionBuild()) return;
  if (features.length === 0 || warnedDeadLiveTypes.has(type)) return;
  const reason = deadLiveReason(type, features);
  if (reason === undefined) return;
  warnedDeadLiveTypes.add(type);
  rendererWarn(
    `[kumiko] useQuery live: true never refreshes: ${reason}. Declare liveEntities on the handler or drop live.`,
  );
}

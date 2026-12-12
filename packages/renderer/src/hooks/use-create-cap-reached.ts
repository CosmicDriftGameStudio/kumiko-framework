import { useCallback, useEffect } from "react";
import { toKebab } from "../app/qn.ts";
import { useLiveEvents } from "../sse/live-events.tsx";
import { subscribeToEntities } from "./live-query-entities.ts";
import { createLiveRefetchScheduler } from "./live-refetch-scheduler.ts";
import { useQuery } from "./use-query.ts";
import { useReloadQueries } from "./use-reload-queries.ts";

// bundled-features depends on the renderer, so importing CapOverviewQueries.capsUsage
// from there would be a package cycle; the query name is repeated here.
const CAPS_USAGE_QUERY = "cap-overview:query:caps:usage";

type CapUsageRow = {
  readonly id: string;
  readonly used: number | null;
  readonly limit: number | null;
};

type CapsUsageData = { readonly rows: readonly CapUsageRow[] };

/** True once the named cap's usage has reached its limit; an unlimited or unknown cap never is. */
export function isCapReached(rows: readonly CapUsageRow[], capName: string | undefined): boolean {
  if (capName === undefined) return false;
  const row = rows.find((candidate) => candidate.id === capName);
  return row !== undefined && row.used !== null && row.limit !== null && row.used >= row.limit;
}

/** Reloads the query type, not just one hook's copy, so a header counter of the app on the same query follows. */
export function useReloadCapUsage(): () => Promise<void> {
  const reloadQueries = useReloadQueries();
  return useCallback(() => reloadQueries(CAPS_USAGE_QUERY), [reloadQueries]);
}

/**
 * Loads the cap usage only when asked to; no rows while loading, on error or without the
 * cap-overview feature, so the server stays the one that rejects. Live events of `entities`
 * (writes from other tabs and devices) reload it, a burst as one request.
 */
export function useCapUsage(
  enabled: boolean,
  entities: readonly string[] = [],
): readonly CapUsageRow[] {
  const usage = useQuery<CapsUsageData>(CAPS_USAGE_QUERY, {}, { enabled });
  const reload = useReloadCapUsage();
  const subscribe = useLiveEvents();
  const entitiesKey = [...new Set(entities.flatMap((entity) => [entity, toKebab(entity)]))]
    .sort()
    .join("\n");
  useEffect(() => {
    // skip: no cap to keep fresh
    if (!enabled || entitiesKey === "") return;
    const scheduler = createLiveRefetchScheduler(reload);
    const unsubscribe = subscribeToEntities(subscribe, entitiesKey.split("\n"), scheduler.trigger);
    return () => {
      unsubscribe();
      scheduler.dispose();
    };
  }, [enabled, entitiesKey, subscribe, reload]);
  return enabled ? (usage.data?.rows ?? []) : [];
}

/** Whether the list's create cap is full; `refetch` reloads the usage after a write of this list. */
export function useCreateCapReached(
  capName: string | undefined,
  entity: string,
): { readonly reached: boolean; readonly refetch: () => Promise<void> } {
  const rows = useCapUsage(capName !== undefined, [entity]);
  const refetch = useReloadCapUsage();
  return { reached: isCapReached(rows, capName), refetch };
}

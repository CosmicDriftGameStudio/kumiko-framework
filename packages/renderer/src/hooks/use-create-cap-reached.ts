import { useCallback, useEffect, useMemo } from "react";
import { toKebab } from "../app/qn.ts";
import { useLiveEvents } from "../sse/live-events.tsx";
import { subscribeToEntities } from "./live-query-entities.ts";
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

/** Loads the cap usage only when asked to; no rows while loading, on error or without the cap-overview feature, so the server stays the one that rejects. */
export function useCapUsage(enabled: boolean): readonly CapUsageRow[] {
  const usage = useQuery<CapsUsageData>(CAPS_USAGE_QUERY, {}, { enabled });
  return enabled ? (usage.data?.rows ?? []) : [];
}

/**
 * Whether the list's create cap is full. `refetch` reloads the usage after a write of this
 * list; the entity's live events do the same for writes from other tabs and devices.
 */
export function useCreateCapReached(
  capName: string | undefined,
  entity: string,
): { readonly reached: boolean; readonly refetch: () => Promise<void> } {
  const enabled = capName !== undefined;
  const rows = useCapUsage(enabled);
  const reloadQueries = useReloadQueries();
  // Reloads the query type, not just this hook's copy, so a header counter of the app on the same query follows.
  const refetch = useCallback(() => reloadQueries(CAPS_USAGE_QUERY), [reloadQueries]);
  const subscribe = useLiveEvents();
  const entities = useMemo(() => [...new Set([entity, toKebab(entity)])], [entity]);
  useEffect(() => {
    // skip: no cap on this list, nothing to keep fresh
    if (!enabled) return;
    return subscribeToEntities(subscribe, entities, () => {
      void refetch();
    });
  }, [enabled, subscribe, entities, refetch]);
  return { reached: isCapReached(rows, capName), refetch };
}

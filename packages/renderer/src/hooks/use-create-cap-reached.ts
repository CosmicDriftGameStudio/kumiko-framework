import { useCallback, useEffect } from "react";
import { toKebab } from "../app/qn.ts";
import { useQueryHub } from "../context/dispatcher-context.tsx";
import { queryHubKey } from "../context/query-hub.ts";
import { useQuery } from "./use-query.ts";
import { useRefetchEvents } from "./use-refetch-events.ts";
import { useReloadQueries } from "./use-reload-queries.ts";

// bundled-features depends on the renderer, so importing CapOverviewQueries.capsUsage
// from there would be a package cycle; the query name is repeated here and pinned by a test there.
export const CAPS_USAGE_QUERY = "cap-overview:query:caps:usage";
const CAPS_USAGE_KEY = queryHubKey(CAPS_USAGE_QUERY, JSON.stringify({}));

type CapUsageRow = {
  readonly id: string;
  readonly used: number | null;
  readonly limit: number | null;
};

// One array for every "nothing known" case: a fresh one per render would defeat the callers' memos.
const NO_ROWS: readonly CapUsageRow[] = [];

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
  const subscribe = useRefetchEvents();
  const entitiesKey = [...new Set(entities.flatMap((entity) => [entity, toKebab(entity)]))]
    .sort((left, right) => left.localeCompare(right))
    .join("\n");
  const hub = useQueryHub();
  // A member without read access gets a 403 on every reload; one answer is enough for this view.
  const denied = usage.error?.httpStatus === 403;
  useEffect(() => {
    // skip: no cap to keep fresh, or the usage is not readable for this user
    if (!enabled || denied || entitiesKey === "") return;
    // The hub entry is shared by every view of this query: one reload per burst, however many watch.
    return hub.watchLive(CAPS_USAGE_KEY, subscribe, entitiesKey.split("\n"));
  }, [enabled, denied, entitiesKey, subscribe, hub]);
  // A failed reload must not keep the last answer: a stale "full" would lock Create for good.
  return enabled && usage.error === null ? (usage.data?.rows ?? NO_ROWS) : NO_ROWS;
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

import { useQuery } from "./use-query.ts";

// bundled-features depends on the renderer, so importing CapOverviewQueries.capsUsage
// from there would be a package cycle; the query name is repeated here.
const CAPS_USAGE_QUERY = "cap-overview:query:caps:usage";

type CapUsageRow = {
  readonly id: string;
  readonly used: number | null;
  readonly limit: number | null;
};

type CapsUsageData = { readonly rows: readonly CapUsageRow[] };

/** True once the named cap's usage has reached its limit. False without a name, while loading, on error or without the cap-overview feature, so the server stays the one that rejects. */
export function useCreateCapReached(capName: string | undefined): boolean {
  const usage = useQuery<CapsUsageData>(CAPS_USAGE_QUERY, {}, { enabled: capName !== undefined });
  if (capName === undefined) return false;
  const row = usage.data?.rows.find((candidate) => candidate.id === capName);
  return row !== undefined && row.used !== null && row.limit !== null && row.used >= row.limit;
}

import { useQuery } from "../hooks/use-query.ts";
import { namedFilterCountPayload } from "./named-filter-facet.ts";

type TotalAnswer = { readonly total?: number };

/** Total of a list as a count: the list's own query, one row, no paging. A failed query or missing rights give undefined. */
export function useListTotal(
  query: string | undefined,
  listPayload: Readonly<Record<string, unknown>>,
): number | undefined {
  const { data, error } = useQuery<TotalAnswer>(query ?? "", namedFilterCountPayload(listPayload), {
    enabled: query !== undefined,
    live: true,
    batch: true,
  });
  if (query === undefined || error !== null) return undefined;
  return typeof data?.total === "number" ? data.total : undefined;
}

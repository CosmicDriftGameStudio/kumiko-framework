import type { EntityListScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import type { DispatcherError } from "../headless/index.ts";
import { useQuery } from "../hooks/use-query.ts";
import { namedFilterCountPayload } from "./named-filter-facet.ts";

type TotalAnswer = { readonly total?: number };

export type ListTotalQuery = {
  /** The last answered total, also while the query failed since. */
  readonly total: number | undefined;
  readonly error: DispatcherError | null;
  readonly answeredAt: number | null;
  readonly refetch: () => Promise<void>;
};

/** The list's own query, one row, no paging; the caller decides what an error means for the shown count. */
export function useListTotalQuery(
  query: string | undefined,
  listPayload: Readonly<Record<string, unknown>>,
): ListTotalQuery {
  const { data, error, refetch, answeredAt } = useQuery<TotalAnswer>(
    query ?? "",
    namedFilterCountPayload(listPayload),
    { enabled: query !== undefined, live: true, batch: true },
  );
  return {
    total: typeof data?.total === "number" ? data.total : undefined,
    error,
    answeredAt,
    refetch,
  };
}

/** Total of a list as a count. A failed query or missing rights give undefined. */
export function useListTotal(
  query: string | undefined,
  listPayload: Readonly<Record<string, unknown>>,
): number | undefined {
  const { total, error } = useListTotalQuery(query, listPayload);
  return query === undefined || error !== null ? undefined : total;
}

/** Rows nested under the same entity are found by the search too, so they count towards offering it. */
export function useNestedListTotal(
  screen: EntityListScreenDefinition,
  query: string | undefined,
): number | undefined {
  return useListTotal(screen.expandableRow?.entity === screen.entity ? query : undefined, {});
}

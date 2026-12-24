import type {
  EntityListScreenDefinition,
  ProjectionListScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { useMemo } from "react";
import { type ListUrlStateApi, useListUrlState } from "../hooks/use-list-url-state.ts";
import { normalizeDefaultFilters } from "./list-facets.ts";

type NamedFilterScreen = Pick<
  EntityListScreenDefinition | ProjectionListScreenDefinition,
  "id" | "namedFilters" | "defaultNamedFilter" | "defaultFilters"
>;

/** The URL named filter is the only one a reset can remove; the default comes back right after. */
export function namedFilterResetOf(
  urlState: Pick<ListUrlStateApi, "namedFilter" | "setNamedFilter">,
): (() => void) | undefined {
  return urlState.namedFilter === undefined ? undefined : () => urlState.setNamedFilter(undefined);
}

export function useNamedFilterUrlState(screen: NamedFilterScreen): {
  readonly urlState: ListUrlStateApi;
  readonly defaultFilters: ReturnType<typeof normalizeDefaultFilters>;
  readonly activeNamedFilter: string | undefined;
} {
  // A default named filter is active while the URL names none; the hook drops author defaults only for a
  // URL-named filter, so drop them here too or the UI would show a choice the query never sends.
  const defaultFilters = useMemo(
    () =>
      screen.defaultNamedFilter === undefined
        ? normalizeDefaultFilters(screen.defaultFilters)
        : normalizeDefaultFilters(undefined),
    [screen.defaultFilters, screen.defaultNamedFilter],
  );
  const urlState = useListUrlState(screen.id, defaultFilters);
  // Gated on the screen offering named filters, so a stale URL cannot send a param the list rejects.
  const activeNamedFilter =
    screen.namedFilters === undefined
      ? undefined
      : (urlState.namedFilter ?? screen.defaultNamedFilter);
  return { urlState, defaultFilters, activeNamedFilter };
}

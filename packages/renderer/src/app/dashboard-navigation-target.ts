import { listNamedFilterUrlKey } from "../hooks/use-list-url-state.ts";
import { lastSegment } from "./qn.ts";

export type DashboardNavigationTarget = {
  readonly screen: string;
  readonly namedFilter?: string;
  readonly params?: Readonly<Record<string, string>>;
};

/** One resolver for stat tiles, list footers and stat-group links, so a namedFilter always lands
 *  as `<screenId>.filter` and the three never drift. */
export function dashboardNavigationParts(navigate: DashboardNavigationTarget): {
  readonly target: { readonly screenId: string };
  readonly options: { readonly searchParams: Record<string, string> } | undefined;
} {
  const target = { screenId: lastSegment(navigate.screen) };
  const searchParams: Record<string, string> = {
    ...navigate.params,
    ...(navigate.namedFilter !== undefined && {
      [listNamedFilterUrlKey(target.screenId)]: navigate.namedFilter,
    }),
  };
  return { target, options: Object.keys(searchParams).length === 0 ? undefined : { searchParams } };
}

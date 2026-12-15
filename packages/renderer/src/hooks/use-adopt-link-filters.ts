import { useEffect, useMemo } from "react";
import { useNav } from "../app/nav.tsx";
import { lastSegment } from "../app/qn.ts";
import { listFilterUrlKey } from "./use-list-url-state.ts";

/**
 * A link may open a list with a plain search param named like one of the list's filters
 * (`?importState=imported`). It moves into the list's own filter key, so the filter shows as set and the
 * normal filter UI can remove it. Params naming no filter are left alone and never reach the list query,
 * because the list reads only its prefixed keys. The list must not mount (so no unfiltered query goes out) while `pending`; see LinkFilterGate.
 * A list embedded in another screen (dashboard tile, detail page) leaves the params alone: they belong to
 * the routed screen, which may read one of the same name itself.
 */
export function useAdoptLinkFilters(
  screenId: string,
  filterFields: readonly string[],
): { readonly pending: boolean } {
  const nav = useNav();
  const params = nav.searchParams;
  const isRoutedScreen =
    nav.route !== undefined && lastSegment(nav.route.screenId) === lastSegment(screenId);
  // Callers build the array anew each render; its content is the identity.
  const fieldKey = filterFields.join("\n");
  const updates = useMemo(() => {
    const out: Record<string, string | null> = {};
    if (!isRoutedScreen) return out;
    for (const field of fieldKey.split("\n")) {
      if (field === "") continue;
      const value = params[field];
      if (value === undefined) continue;
      out[field] = null;
      const prefixedKey = listFilterUrlKey(screenId, field);
      // An explicit choice in the list's own key wins over the link's plain param.
      if (value !== "" && params[prefixedKey] === undefined) out[prefixedKey] = value;
    }
    return out;
  }, [params, fieldKey, screenId, isRoutedScreen]);
  const pending = Object.keys(updates).length > 0;
  const { setSearchParams } = nav;
  useEffect(() => {
    if (pending) setSearchParams({ ...updates, [`${screenId}.page`]: null });
  }, [pending, updates, setSearchParams, screenId]);
  return { pending };
}

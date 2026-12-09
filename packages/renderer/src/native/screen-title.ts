import { lastSegment } from "../app/qn.ts";
import { screenTitleKey } from "../app/shell-breadcrumb.ts";

/**
 * The bar title of a screen: its menu label. A menu label names creating ("New task"), so with a record id the
 * screen's own title is used instead, or none when it has none, like a system app's edit page.
 */
export function screenTitle(
  route: { readonly screenId: string; readonly entityId?: string | undefined },
  labels: ReadonlyMap<string, string>,
  t: (key: string) => string,
): string {
  // A route carries the qualified id ("feature:screen:id"); title keys use the short one.
  const key = screenTitleKey(lastSegment(route.screenId));
  const own = t(key);
  const label = labels.get(route.screenId);
  if (label !== undefined) {
    if (route.entityId === undefined) return t(label);
    return own === key ? "" : own;
  }
  return own === key ? route.screenId : own;
}

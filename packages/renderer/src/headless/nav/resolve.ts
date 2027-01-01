import type { NavDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import { isUiAccessGranted } from "@cosmicdrift/kumiko-framework/ui-types";
import type { NavNode, NavTree, ResolveNavigationOptions } from "./types.ts";

function collapseFlagsOf(
  entry: NavDefinition,
): Pick<NavNode, "collapsible" | "collapsedByDefault"> {
  return {
    ...(entry.collapsible !== undefined && { collapsible: entry.collapsible }),
    ...(entry.collapsedByDefault !== undefined && { collapsedByDefault: entry.collapsedByDefault }),
  };
}

function navNodeOf(entry: NavDefinition, children: NavNode[]): NavNode {
  return {
    qualifiedName: entry.id,
    label: entry.label,
    order: entry.order ?? 0,
    children,
    ...(entry.icon !== undefined && { icon: entry.icon }),
    ...(entry.screen !== undefined && { screen: entry.screen }),
    ...(entry.target !== undefined && { target: entry.target }),
    ...(entry.actions !== undefined && { actions: entry.actions }),
    ...(entry.createAction !== undefined && { createAction: entry.createAction }),
    ...(entry.provider !== undefined && { provider: entry.provider }),
    ...(entry.badge !== undefined && { badge: entry.badge }),
    ...(entry.home !== undefined && { home: entry.home }),
    ...(entry.display !== undefined && { display: entry.display }),
    ...(entry.mergedScreens !== undefined && { mergedScreens: entry.mergedScreens }),
    ...collapseFlagsOf(entry),
  };
}

// Assembles the renderable nav tree from the registry's pre-grouped
// indexes (topLevel + byParent). Walks top-down: each node is
// access-checked; a hidden parent drops its entire subtree implicitly
// because we never recurse into it. Siblings sort by `order` (ascending,
// default 0), tie-broken by qualified name so renders stay deterministic
// across registry iteration orders. A pure group (no screen, target,
// provider or createAction) whose children are all hidden or absent is
// dropped too.
//
// Pure — same inputs produce the same tree. The renderer memoizes the
// result and only recomputes when the registry changes (rare — boot
// only) or the user's roles change (logout/login, tenant-switch).
export function resolveNavigation(options: ResolveNavigationOptions): NavTree {
  const { source, user } = options;

  function build(entry: NavDefinition): NavNode | null {
    // Shared default-visible UI predicate, not hasAccess from the engine:
    // that module pulls server-side deps and would break bundle purity.
    if (!isUiAccessGranted(entry.access, user?.roles)) return null;
    // `entry.id` is already the qualified name — the registry stores
    // it that way. No reverse-index lookup needed.
    const children: NavNode[] = [];
    for (const child of source.byParent(entry.id)) {
      const node = build(child);
      if (node !== null) children.push(node);
    }
    // A pure group (nothing to open itself) with nothing visible below it
    // would render as an empty, unclickable heading.
    if (children.length === 0 && isPureGroup(entry)) return null;
    children.sort(bySortKey);
    return navNodeOf(entry, children);
  }

  const roots: NavNode[] = [];
  const administration: NavNode[] = [];
  for (const entry of source.topLevel) {
    const node = build(entry);
    if (node === null) continue;
    const isAdministration =
      source.groupAdminArea === true &&
      (entry.menuGroup ?? (entry.adminArea === undefined ? "main" : "administration")) ===
        "administration";
    (isAdministration ? administration : roots).push(node);
  }
  roots.sort(bySortKey);
  administration.sort(bySortKey);
  // A group around a single entry would only add a click.
  if (administration.length < 2) return [...roots, ...administration];
  return [...roots, administrationGroup(administration)];
}

export const ADMINISTRATION_NAV_QN = "kumiko:nav:administration";

function administrationGroup(children: readonly NavNode[]): NavNode {
  return {
    qualifiedName: ADMINISTRATION_NAV_QN,
    label: "kumiko.nav.administration",
    icon: "shield",
    collapsible: true,
    collapsedByDefault: true,
    order: Number.MAX_SAFE_INTEGER,
    children,
  };
}

function isPureGroup(entry: NavDefinition): boolean {
  return (
    entry.screen === undefined &&
    entry.target === undefined &&
    entry.provider === undefined &&
    entry.actions === undefined &&
    entry.createAction === undefined
  );
}

export function bySortKey(
  a: Pick<NavNode, "order" | "qualifiedName">,
  b: Pick<NavNode, "order" | "qualifiedName">,
): number {
  // Primary key: `order` ascending. Secondary: qualifiedName alphabetic,
  // which is a stable fallback — the registry-iteration order isn't
  // guaranteed across boots, so tied-order entries would otherwise
  // shuffle between renders.
  if (a.order !== b.order) return a.order - b.order;
  return a.qualifiedName.localeCompare(b.qualifiedName);
}

import type {
  NavBadgeDefinition,
  NavDefinition,
  NavMergedScreen,
  TargetRef,
  TreeAction,
} from "@cosmicdrift/kumiko-framework/ui-types";

// A single resolved nav entry as the renderer consumes it. Labels are NOT
// translated yet — nav can be used in SSR contexts where the locale isn't
// known at resolve time; the renderer runs `label` through
// LocaleResolver.translate() when it draws the sidebar/topbar item.
//
// Identity: `qualifiedName` is the same QN the registry uses
// ("{feature}:nav:{id}"). Renderers key off this for active-route tracking
// and for `parent` matching in screen extensions.
export type NavNode = {
  readonly qualifiedName: string;
  readonly label: string;
  // From a provider's TreeNode.labelKey: translated when the bundle has it, else `label`.
  readonly labelKey?: string;
  readonly icon?: string;
  readonly screen?: string;
  // Polymorphic click target (EditorPanel via dispatch) — alternative to
  // `screen`. A node carries screen XOR target.
  readonly target?: TargetRef;
  // Hover actions and the "+" affordance, passed through from the NavDefinition.
  readonly actions?: readonly TreeAction[];
  readonly createAction?: TreeAction;
  // true → Children come at runtime from a nav-provider (lazy +
  // SSE-live), not from `children`. The renderer makes the node expandable.
  readonly provider?: boolean;
  // A top-level pure group drawn as an expandable row instead of a section heading.
  readonly collapsible?: true;
  // Starts closed (with `collapsible`) until the user or the active screen decides otherwise.
  readonly collapsedByDefault?: true;
  readonly badge?: NavBadgeDefinition;
  // The native shell opens this entry first when its screen is a dashboard.
  readonly home?: boolean;
  // A pure group drawn as a static, non-clickable heading at any level.
  readonly display?: "heading";
  readonly mergedScreens?: readonly NavMergedScreen[];
  readonly order: number;
  readonly children: readonly NavNode[];
};

// The tree returned by resolveNavigation. Empty when the user can see no
// entries — renderer draws a fallback ("no navigation available" or just
// a blank sidebar, app decision).
export type NavTree = readonly NavNode[];

// Minimal registry surface resolveNavigation reads from. Deliberately
// narrower than the full Registry — keeps the resolver test-friendly
// (callers can stub with a two-field plain object) and pins the
// coupling to just the two index-accessors the resolver actually uses:
//
//   - `topLevel` : roots list (entries with no parent). Pre-grouped in
//                  the registry — resolver starts its walk here.
//   - `byParent` : O(1) children lookup by parent qualified name. The
//                  walk descends into this for each node; access-gating
//                  happens top-down, so a hidden parent implicitly
//                  hides the whole subtree.
//
// Note: the registry stores each NavDefinition with its `id` already
// qualified ("feature:nav:short"); resolveNavigation reads that directly.
//
// Production callers pass:
//   { topLevel: registry.getTopLevelNavs(),
//     byParent: (qn) => registry.getNavsByParent(qn) }
export type NavRegistrySlice = {
  readonly topLevel: readonly NavDefinition[];
  readonly byParent: (parentQualifiedName: string) => readonly NavDefinition[];
  // Folds the top-level `adminArea` entries into one closed group at the end of the menu.
  readonly groupAdminArea?: boolean;
};

// Options passed to resolveNavigation.
export type ResolveNavigationOptions = {
  readonly source: NavRegistrySlice;
  // Current session user. Access-rule enforcement compares
  // rule.roles against user.roles. When user is undefined, ONLY
  // entries with `access: { openToAll: { reason } }` (or no access declared)
  // survive — matches the "anonymous visit" semantic.
  readonly user?: {
    readonly id: string;
    readonly roles: readonly string[];
  };
};

export type { NavDefinition };

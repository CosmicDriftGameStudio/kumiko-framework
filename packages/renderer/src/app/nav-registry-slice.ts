import type { AccessRule, NavDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import type { NavRegistrySlice } from "../headless/index.ts";
import { type AppSchema, type FeatureSchema, toAppSchema } from "./feature-schema.ts";
import { qualifyNavId } from "./qualify-nav-id.ts";

export function qualifyScreenId(feature: string, id: string): string {
  return id.includes(":screen:") ? id : `${feature}:screen:${id}`;
}

export function buildScreenAccessMap(app: AppSchema): Map<string, AccessRule | undefined> {
  const map = new Map<string, AccessRule | undefined>();
  for (const feature of app.features) {
    for (const s of feature.screens) {
      map.set(qualifyScreenId(feature.featureName, s.id), s.access);
    }
  }
  return map;
}

// Backward-compatible single-feature builder. This convenience wrapper around
// buildNavRegistrySliceForApp lets existing tests that call it with
// FeatureSchema remain unchanged.
export function buildNavRegistrySlice(
  schema: FeatureSchema,
  allowedNavQns?: ReadonlySet<string>,
): NavRegistrySlice {
  return buildNavRegistrySliceForApp(toAppSchema(schema), allowedNavQns);
}

// Multi-feature variant. Iterates over all features, qualifying each entry
// with its own featureName. Feature order follows AppSchema, and nav order
// follows each feature's declaration order.
//
// Cross-feature workspaces are supported natively: `navMembers` reference QNs,
// and the filter selects the correct entries regardless of their feature.
export function buildNavRegistrySliceForApp(
  app: AppSchema,
  allowedNavQns?: ReadonlySet<string>,
): NavRegistrySlice {
  const screenAccessByQn = buildScreenAccessMap(app);
  const qualified: NavDefinition[] = [];
  for (const feature of app.features) {
    for (const n of feature.navs ?? []) {
      const screen =
        n.screen !== undefined ? qualifyScreenId(feature.featureName, n.screen) : undefined;
      // Nav entries without their own `access` inherit the referenced
      // screen's access rule — otherwise a broader workspace/parent access
      // lets a role see a nav entry whose target screen 403s them.
      // An explicit `n.access` always wins; inheritance only fills the gap.
      const inheritedAccess =
        n.access ?? (screen !== undefined ? screenAccessByQn.get(screen) : undefined);
      qualified.push({
        ...n,
        id: qualifyNavId(feature.featureName, n.id),
        ...(n.parent !== undefined && { parent: qualifyNavId(feature.featureName, n.parent) }),
        ...(screen !== undefined && { screen }),
        ...(inheritedAccess !== undefined && { access: inheritedAccess }),
      });
    }
  }
  const existing = dropNavsWithNonexistentParent(qualified);
  // Workspace filter: drop nav entries whose qualified id isn't in the
  // allow-set. A child whose parent gets dropped surfaces as a top-level
  // entry — the workspace owner should list parents explicitly if they
  // want the grouping preserved.
  const filtered =
    allowedNavQns !== undefined ? existing.filter((n) => allowedNavQns.has(n.id)) : existing;
  const allowedQnSet = new Set(filtered.map((n) => n.id));
  const topLevel: NavDefinition[] = [];
  const byParentMap = new Map<string, NavDefinition[]>();
  for (const nav of filtered) {
    // Treat the entry as top-level when its parent isn't visible — keeps
    // children visible after filtering, even if the workspace omits the
    // parent group from its members list.
    const hasVisibleParent = nav.parent !== undefined && allowedQnSet.has(nav.parent);
    if (hasVisibleParent && nav.parent !== undefined) {
      const list = byParentMap.get(nav.parent) ?? [];
      list.push(nav);
      byParentMap.set(nav.parent, list);
    } else {
      topLevel.push(nav);
    }
  }
  return {
    topLevel,
    byParent: (parent) => byParentMap.get(parent) ?? [],
    // Apps with workspaces sort their admin entries into a workspace of their own.
    groupAdminArea: (app.workspaces?.length ?? 0) === 0,
  };
}

// A parent absent from the (role-projected) schema is not a workspace
// filter result: the child must not leak to the top level. Transitive.
// Parents removed by an allowlist (filterAppSchemaNavsByAllowlist) are not
// absent here: that helper already lifted their children to the top level.
function dropNavsWithNonexistentParent(navs: readonly NavDefinition[]): NavDefinition[] {
  let current = [...navs];
  for (;;) {
    const ids = new Set(current.map((n) => n.id));
    const kept = current.filter((n) => n.parent === undefined || ids.has(n.parent));
    if (kept.length === current.length) return current;
    current = kept;
  }
}

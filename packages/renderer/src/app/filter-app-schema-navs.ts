import type { AppSchema, FeatureSchema } from "./feature-schema.ts";
import { qualifyScreenId } from "./nav-registry-slice.ts";
import { qualifyNavId } from "./qualify-nav-id.ts";

export type NavReparentOverride = {
  readonly parent?: string;
  readonly order?: number;
  /** i18n key replacing the entry's label. */
  readonly label?: string;
  /** Drops the entry from the menu; its screen stays reachable by URL. */
  readonly hidden?: boolean;
  /** Qualified name of another nav entry: this entry stops being a row of its own, the target row stays active while this entry's screen is open, and the screens of the group show a tab bar. Ignored while the target does not exist, is hidden, or is merged into another row itself. */
  readonly mergeInto?: string;
};

type SchemaNav = NonNullable<FeatureSchema["navs"]>[number];

// A hidden or itself merged target is dropped, which would take the merged screen with it.
function canMergeInto(
  mergeInto: string,
  navQn: string,
  existingNavQns: ReadonlySet<string>,
  overrides: ReadonlyMap<string, NavReparentOverride>,
): boolean {
  const target = overrides.get(mergeInto);
  return (
    mergeInto !== navQn &&
    existingNavQns.has(mergeInto) &&
    target?.hidden !== true &&
    target?.mergeInto === undefined
  );
}

function mergedScreenOf(
  featureName: string,
  nav: SchemaNav,
  screen: string,
  override: NavReparentOverride,
): NavMergedScreenOf {
  return {
    screen: qualifyScreenId(featureName, screen),
    label: override.label ?? nav.label,
    order: override.order ?? nav.order ?? 0,
    ...(nav.access !== undefined && { access: nav.access }),
  };
}

function rewrittenNav(
  nav: SchemaNav,
  override: NavReparentOverride | undefined,
  merged: readonly NavMergedScreenOf[] | undefined,
): SchemaNav {
  if (override === undefined && merged === undefined) return nav;
  return {
    ...nav,
    ...(override?.parent !== undefined && { parent: override.parent }),
    ...(override?.order !== undefined && { order: override.order }),
    ...(override?.label !== undefined && { label: override.label }),
    ...(merged !== undefined && { mergedScreens: merged }),
  };
}

// Rewrites the navs named in `overrides` (keyed by the nav's qualified QN):
// parent/order, label, hiding and merging into another row. Every other nav and
// schema field stays untouched. This is how an app reshapes a foreign,
// otherwise-unmodifiable nav (a bundled feature's own entry, a
// settings-hub-synthesized one): the boot-validator only lets a feature
// re-parent navs it registered itself.
export function reparentAppSchemaNavs(
  schema: AppSchema,
  overrides: ReadonlyMap<string, NavReparentOverride>,
): AppSchema {
  if (overrides.size === 0) return schema;
  const existingNavQns = new Set(
    schema.features.flatMap((feature) =>
      (feature.navs ?? []).map((nav) => qualifyNavId(feature.featureName, nav.id)),
    ),
  );
  const mergedByTarget = new Map<string, NavMergedScreenOf[]>();
  const droppedNavQns = new Set<string>();
  for (const feature of schema.features) {
    for (const nav of feature.navs ?? []) {
      const navQn = qualifyNavId(feature.featureName, nav.id);
      const override = overrides.get(navQn);
      if (override === undefined) continue;
      if (override.hidden === true) {
        droppedNavQns.add(navQn);
        continue;
      }
      const { mergeInto } = override;
      if (
        mergeInto === undefined ||
        nav.screen === undefined ||
        !canMergeInto(mergeInto, navQn, existingNavQns, overrides)
      ) {
        continue;
      }
      droppedNavQns.add(navQn);
      const merged = mergedByTarget.get(mergeInto) ?? [];
      merged.push(mergedScreenOf(feature.featureName, nav, nav.screen, override));
      mergedByTarget.set(mergeInto, merged);
    }
  }
  return {
    ...schema,
    features: schema.features.map((feature): FeatureSchema => {
      if (feature.navs === undefined) return feature;
      return {
        ...feature,
        navs: feature.navs.flatMap((nav): SchemaNav[] => {
          const navQn = qualifyNavId(feature.featureName, nav.id);
          if (droppedNavQns.has(navQn)) return [];
          return [rewrittenNav(nav, overrides.get(navQn), mergedByTarget.get(navQn))];
        }),
      };
    }),
  };
}

type NavMergedScreenOf = NonNullable<SchemaNav["mergedScreens"]>[number];

// Reduces every feature's `navs` to the app's sidebar allowlist, leaving
// screens/entities/handlers/translations and every other schema field
// untouched. Pure and defensive: a feature with no `navs` passes through
// unchanged, and a feature whose every nav gets stripped ends up with an
// empty `navs` array, never `undefined` turned into something broken.
//
// An allowed nav whose parent exists but is not on the allowlist (and which has
// no reparent override) loses its `parent` and surfaces at the top level, the same
// as with `allowedNavQns` in buildNavRegistrySliceForApp; without that,
// dropNavsWithNonexistentParent would drop it silently.
//
// `reparentOverrides` re-parents the surviving navs (see reparentAppSchemaNavs).
export function filterAppSchemaNavsByAllowlist(
  schema: AppSchema,
  allowedNavQns: ReadonlySet<string>,
  reparentOverrides: ReadonlyMap<string, NavReparentOverride> = new Map(),
): AppSchema {
  const existingNavQns = new Set(
    schema.features.flatMap((feature) =>
      (feature.navs ?? []).map((nav) => qualifyNavId(feature.featureName, nav.id)),
    ),
  );
  const parentFilteredOut = (featureName: string, nav: NavOf): boolean => {
    if (nav.parent === undefined) return false;
    const parentQn = qualifyNavId(featureName, nav.parent);
    return existingNavQns.has(parentQn) && !allowedNavQns.has(parentQn);
  };
  const allowed: AppSchema = {
    ...schema,
    features: schema.features.map((feature): FeatureSchema => {
      if (feature.navs === undefined) return feature;
      return {
        ...feature,
        navs: feature.navs
          .filter((nav) => allowedNavQns.has(qualifyNavId(feature.featureName, nav.id)))
          .map((nav) =>
            parentFilteredOut(feature.featureName, nav) &&
            reparentOverrides.get(qualifyNavId(feature.featureName, nav.id))?.parent === undefined
              ? withoutParent(nav)
              : nav,
          ),
      };
    }),
  };
  return reparentAppSchemaNavs(allowed, reparentOverrides);
}

type NavOf = NonNullable<FeatureSchema["navs"]>[number];

function withoutParent(nav: NavOf): NavOf {
  const { parent: _filteredOutParent, ...topLevelNav } = nav;
  return topLevelNav;
}

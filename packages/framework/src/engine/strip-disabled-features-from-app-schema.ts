// Tenant-level counterpart to projectAppSchemaForRoles: removes the UI surface
// (screens, navs, content collections, workspaces) of features the tenant has
// switched off via r.toggleable(). Entities and translations stay — enabled
// features may still reference them. Screens that declare a `fallback` (plus
// the same-feature screens those fallbacks name) are the exception: their
// visibleWhen probe is rejected by the feature gate for this tenant, which is
// what makes the renderer show the fallback (e.g. an upgrade notice). Dropping
// them would also drop every nav of another feature pointing at them, so the
// fallback could never be reached. Run BEFORE the role projection: it keeps
// only targets that exist in the schema, so once the disabled screens/navs are
// gone it also drops every action, redirect, nav and workspace member that
// pointed at them. The one reference it does not resolve is a nav `parent`
// pointing at a missing nav; that is pruned here.

import type { NavDefinition } from "@cosmicdrift/kumiko-types/nav";
import { fallbackTargets } from "@cosmicdrift/kumiko-types/screen";
import { errorMessageOf } from "@cosmicdrift/kumiko-types/type-guards";
import { createFallbackLogger, scrubLogText } from "../logging/index.ts";
import type { AppSchema, FeatureSchema } from "../ui-types/app-schema.ts";
import { compareByCodepoint } from "../utils/compare.ts";
import { resolveScreenTargetQn } from "./boot-validator/screens.ts";
import { workspaceOwnerOf } from "./build-app-schema.ts";
import { isToggleableFeature } from "./effective-features.ts";
import { isPureGroupingNav } from "./project-app-schema-for-roles.ts";
import { isValidQn, qualifyEntityName } from "./qualified-name.ts";
import type { EffectiveFeaturesResolver } from "./tier-resolver-extension.ts";
import type { Registry } from "./types/feature.ts";
import type { TenantId } from "./types/identifiers.ts";

const schemaLogger = createFallbackLogger("app-schema");

// Sorted, so the result doubles as a stable cache key. The trial gate is
// consulted like the dispatcher's feature gate does, but only for toggleable
// features: a trial can only unlock tier (toggleable) features, so a
// cascade-disabled always-on feature needs no gate call. A failing gate counts
// as "not unlocked" (the handlers answer 403 then anyway), so a gate outage
// hides the add-on instead of taking the whole schema endpoint down.
export async function resolveDisabledFeatureNames(
  registry: Registry,
  effectiveFeatures: EffectiveFeaturesResolver,
  tenantId: TenantId,
): Promise<readonly string[]> {
  const enabled = effectiveFeatures(tenantId);
  const trialGate = effectiveFeatures.trialGate;
  const disabled = [...registry.features].filter(([featureName]) => !enabled.has(featureName));
  const unlockedByTrial = await Promise.all(
    disabled.map(async ([featureName, feature]) => {
      if (trialGate === undefined || !isToggleableFeature(feature)) return false;
      try {
        return await trialGate(tenantId, featureName);
      } catch (error) {
        schemaLogger.warn("trial gate failed, treating feature as not unlocked", {
          featureName,
          error: scrubLogText(errorMessageOf(error)),
        });
        return false;
      }
    }),
  );
  return disabled
    .filter((_, index) => !unlockedByTrial[index])
    .map(([featureName]) => featureName)
    .sort(compareByCodepoint);
}

type PlacedNav = {
  readonly featureName: string;
  readonly nav: NavDefinition;
  readonly qn: string;
  readonly parentQn: string | undefined;
};

function placeNavs(features: readonly FeatureSchema[]): readonly PlacedNav[] {
  return features.flatMap(({ featureName, navs }) =>
    (navs ?? []).map((nav) => ({
      featureName,
      nav,
      qn: qualifyEntityName(featureName, "nav", nav.id),
      parentQn:
        nav.parent === undefined || isValidQn(nav.parent)
          ? nav.parent
          : qualifyEntityName(featureName, "nav", nav.parent),
    })),
  );
}

// Navs of enabled features whose parent chain ends in a removed nav, plus pure grouping
// navs whose children are all removed (an empty section the role projection cannot drop,
// because it only drops groups that still have children).
function collectOrphanedNavQns(
  navs: readonly PlacedNav[],
  removedNavQns: Set<string>,
): ReadonlySet<string> {
  const childrenByParent = Map.groupBy(navs, (placed) => placed.parentQn);
  const isOrphan = ({ nav, qn, parentQn }: PlacedNav) => {
    if (parentQn !== undefined && removedNavQns.has(parentQn)) return true;
    const children = childrenByParent.get(qn) ?? [];
    return (
      isPureGroupingNav(nav) &&
      children.length > 0 &&
      children.every((child) => removedNavQns.has(child.qn))
    );
  };
  const orphaned = new Set<string>();
  let changed = true;
  while (changed) {
    changed = false;
    for (const placed of navs) {
      if (removedNavQns.has(placed.qn) || !isOrphan(placed)) continue;
      removedNavQns.add(placed.qn);
      orphaned.add(placed.qn);
      changed = true;
    }
  }
  return orphaned;
}

// Fail-closed for the kept screens: the server gate rejects their handlers and
// queries for the tenant, only the schema entry stays so the fallback can render.
function screensKeptForFallback(feature: FeatureSchema): FeatureSchema["screens"] {
  const qnOf = (screenId: string) => qualifyEntityName(feature.featureName, "screen", screenId);
  const byQn = new Map(feature.screens.map((screen) => [qnOf(screen.id), screen]));
  const kept = new Set<string>();
  const pending = feature.screens.filter((screen) => screen.fallback !== undefined);
  for (const screen of pending) kept.add(qnOf(screen.id));
  while (pending.length > 0) {
    const fallback = pending.pop()?.fallback;
    if (fallback === undefined) continue;
    for (const fallbackTarget of fallbackTargets(fallback)) {
      const targetQn = resolveScreenTargetQn(feature.featureName, fallbackTarget);
      const target = byQn.get(targetQn);
      if (target === undefined || kept.has(targetQn)) continue;
      kept.add(targetQn);
      pending.push(target);
    }
  }
  return feature.screens.filter((screen) => kept.has(qnOf(screen.id)));
}

function disabledFeatureSchema(feature: FeatureSchema): FeatureSchema {
  const {
    navs: _navs,
    contentCollections: _collections,
    workspaces: _ws,
    queryLiveEntities: _live,
    ...rest
  } = feature;
  return { ...rest, screens: screensKeptForFallback(feature) };
}

function withoutNavs(feature: FeatureSchema, removed: ReadonlySet<string>): FeatureSchema {
  if (removed.size === 0 || feature.navs === undefined) return feature;
  const navs = feature.navs.filter(
    (nav) => !removed.has(qualifyEntityName(feature.featureName, "nav", nav.id)),
  );
  if (navs.length === feature.navs.length) return feature;
  const { navs: _navs, ...rest } = feature;
  return navs.length > 0 ? { ...rest, navs } : rest;
}

// Workspace ids are unique per feature only, so the owner decides. A definition the build did
// not register (schema assembled elsewhere) falls back to the short id.
function enabledWorkspaces(
  schema: AppSchema,
  registry: Registry,
  disabled: ReadonlySet<string>,
): AppSchema["workspaces"] {
  const disabledWorkspaceIds = new Set(
    [...disabled].flatMap((featureName) =>
      Object.keys(registry.features.get(featureName)?.workspaces ?? {}),
    ),
  );
  return schema.workspaces?.filter((ws) => {
    const owner = workspaceOwnerOf(ws.definition);
    return owner === undefined ? !disabledWorkspaceIds.has(ws.definition.id) : !disabled.has(owner);
  });
}

export function stripDisabledFeaturesFromAppSchema(
  schema: AppSchema,
  registry: Registry,
  disabledFeatureNames: readonly string[],
): AppSchema {
  if (disabledFeatureNames.length === 0) return schema;
  const disabled = new Set(disabledFeatureNames);

  const navs = placeNavs(schema.features);
  const removedNavQns = new Set(
    navs.filter((placed) => disabled.has(placed.featureName)).map((placed) => placed.qn),
  );
  const orphanedNavQns = collectOrphanedNavQns(navs, removedNavQns);
  const features = schema.features.map((feature) =>
    disabled.has(feature.featureName)
      ? disabledFeatureSchema(feature)
      : withoutNavs(feature, orphanedNavQns),
  );

  const workspaces = enabledWorkspaces(schema, registry, disabled);
  const { workspaces: _original, ...restSchema } = schema;
  return {
    ...restSchema,
    features,
    ...(workspaces !== undefined && workspaces.length > 0 && { workspaces }),
  };
}

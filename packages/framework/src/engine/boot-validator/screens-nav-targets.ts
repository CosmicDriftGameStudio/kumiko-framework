import { compareByCodepoint } from "../../utils/compare.ts";
import { parseRefTarget } from "../parse-ref-target.ts";
import { isValidQn, parseQn, qualifyEntityName } from "../qualified-name.ts";
import type { FeatureDefinition } from "../types/index.ts";
import type { ScreenDefinition } from "../types/screen.ts";
import { bootRuleError } from "./boot-rule.ts";
import { screenPlace } from "./place.ts";
import { SCREEN_ACTION_RULES } from "./screens-actions-rules.ts";
import type { ScreenValidationContext } from "./screens-kind-shared.ts";
import { LIST_SCREEN_RULES } from "./screens-lists-rules.ts";

export type NavigateTargetLookups = {
  readonly allScreenQns: ReadonlySet<string>;
  readonly navTargetShortIds: ReadonlySet<string>;
  readonly screensByShortId: ReadonlyMap<
    string,
    ReadonlyArray<{ readonly featureName: string; readonly screen: ScreenDefinition }>
  >;
  readonly detailForScreens: ReadonlyMap<
    string,
    { readonly featureName: string; readonly screen: ScreenDefinition }
  >;
};

// redirect/cancelTarget accept either a same-feature short id (unchanged
// behavior, qualified against the owning feature) or a fully-qualified
// cross-feature screen QN (`<feature>:screen:<id>`) given verbatim — a
// short id can never itself be a valid QN (QN_SEGMENT forbids colons), so
// the two forms don't collide.
export function resolveScreenTargetQn(featureName: string, target: string): string {
  return isValidQn(target) ? target : qualifyEntityName(featureName, "screen", target);
}

// A navigate `screen` target is a short id (first feature registering it, like the
// router) or a screen QN (the entry of exactly that feature).
export function findScreenEntryForNavTarget<E extends { readonly featureName: string }>(
  screensByShortId: ReadonlyMap<string, ReadonlyArray<E>>,
  target: string,
): (E & { readonly shortId: string }) | undefined {
  if (!isValidQn(target)) {
    const match = screensByShortId.get(target)?.[0];
    return match === undefined ? undefined : { ...match, shortId: target };
  }
  const { scope, type, name } = parseQn(target);
  if (type !== "screen") return undefined;
  const match = screensByShortId.get(name)?.find((entry) => entry.featureName === scope);
  return match === undefined ? undefined : { ...match, shortId: name };
}

export function findScreenByQn(
  featureMap: ReadonlyMap<string, FeatureDefinition>,
  screenQn: string,
): ScreenDefinition | undefined {
  const [featureName = "", , shortId = ""] = screenQn.split(":");
  return featureMap.get(featureName)?.screens[shortId];
}

export function findNavTargetEntry(
  feature: Pick<FeatureDefinition, "name">,
  target: string,
  lookups: NavigateTargetLookups,
) {
  const targetQn = resolveScreenTargetQn(feature.name, target);
  return lookups.screensByShortId
    .get(targetQn.slice(targetQn.lastIndexOf(":") + 1))
    ?.find((entry) => qualifyEntityName(entry.featureName, "screen", entry.screen.id) === targetQn);
}

export function validateScreenNavTarget(
  ctx: ScreenValidationContext,
  site: ScreenSite,
  fieldName: string,
  value: string,
): void {
  const { featureName } = site;
  const candidateQn = resolveScreenTargetQn(featureName, value);
  if (!ctx.allScreenQns.has(candidateQn)) {
    throw bootRuleError(SCREEN_ACTION_RULES.navTargetUnresolved, {
      message:
        `${site.where} ${fieldName} "${value}" ` +
        `does not resolve to a registered screen (checked "${candidateQn}"). Known screens ` +
        `in this feature: ${
          [...Object.keys(ctx.feature.screens)].sort(compareByCodepoint).join(", ") || "(none)"
        }.`,
    });
  }
}

// Two features registering the same short screen-id is a silent routing
// footgun: create-app.tsx's runtime router resolves a bare navigate-target
// id by scanning features[] and taking the first match — the collision
// never surfaces as an error, the second feature's screen is just
// unreachable by that id (and always the same one that loses, in whatever
// order the app composed its features).
export function validateScreenShortIdCollisions(
  screensByShortId: ReadonlyMap<
    string,
    ReadonlyArray<{ readonly featureName: string; readonly screen: ScreenDefinition }>
  >,
): void {
  for (const [shortId, entries] of screensByShortId) {
    const featureNames = new Set(entries.map((e) => e.featureName));
    if (featureNames.size > 1) {
      throw bootRuleError(SCREEN_ACTION_RULES.screenShortIdCollision, {
        message:
          `Screen short-id "${shortId}" is registered by ${featureNames.size} features ` +
          `(${[...featureNames].join(
            ", ",
          )}) — the runtime router resolves a bare navigate-target ` +
          `id by taking the first match, so all but one of these screens would be unreachable by ` +
          `that id. Give each screen a distinct id.`,
      });
    }
  }
}

// Shared entity-target resolution for reference facets, refEntity columns
// (projectionList/relatedList) and refEntity fields (projectionDetail).
export function assertRefTargetRegistered(
  prefix: string,
  subject: string,
  refTarget: string,
  currentFeatureName: string,
  featureMap: ReadonlyMap<string, FeatureDefinition>,
): void {
  const target = parseRefTarget(refTarget, currentFeatureName);
  const targetFeature = featureMap.get(target.featureName);
  if (targetFeature === undefined) {
    throw bootRuleError(LIST_SCREEN_RULES.refTargetFeatureNotMounted, {
      message:
        `${prefix} ${subject} targets entity "${refTarget}", but feature "${target.featureName}" is not ` +
        `mounted — mount it and declare r.requires({ features: ["${target.featureName}"] }).`,
    });
  }
  if (targetFeature.entities?.[target.entityName] === undefined) {
    throw bootRuleError(LIST_SCREEN_RULES.refTargetEntityUnknown, {
      message:
        `${prefix} ${subject} targets entity "${refTarget}", which does not resolve to a ` +
        `registered entity. Known entities in feature "${target.featureName}": ` +
        `${
          Object.keys(targetFeature.entities ?? {})
            .sort(compareByCodepoint)
            .join(", ") || "(none)"
        }.`,
    });
  }
}

/** The screen under validation; `where` is how every boot error about it starts. */
export type ScreenSite<K extends string = string> = {
  readonly featureName: string;
  readonly screenId: string;
  readonly screenKind: K;
  readonly where: string;
};

export function screenSite<K extends string>(
  featureName: string,
  screenId: string,
  screenKind: K,
): ScreenSite<K> {
  return {
    featureName,
    screenId,
    screenKind,
    where: `${screenPlace(featureName, screenId)} (${screenKind})`,
  };
}

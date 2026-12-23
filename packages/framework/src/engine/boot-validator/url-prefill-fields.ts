// Per target screen, the navigate actions and redirects whose params the target form reads
// as URL prefill.

import { qualifyEntityName } from "../qualified-name.ts";
import type { FeatureDefinition } from "../types/index.ts";
import type { ActionFormScreenDefinition, ScreenDefinition } from "../types/screen.ts";
import { screenPlace } from "./place.ts";
import {
  collectScreensByShortId,
  readsNavigateParamsAsFormPrefill,
  rowFieldExtractorKeys,
} from "./screens.ts";
import { findScreenEntryForNavTarget } from "./screens-nav-targets.ts";
import {
  type NavigateParamsSource,
  navigateParamsSources,
} from "./url-prefill-navigate-actions.ts";

// Per target screen QN, the union of field names any navigate `params` may
// prefill from the URL. Drawer params only count for the submitPrefilled boot rule: a drawer
// hands them to its form directly, not through the page URL.
export function collectUrlPrefillFieldsByScreenQn(
  features: readonly FeatureDefinition[],
): Map<string, Set<string>> {
  const result = new Map<string, Set<string>>();
  for (const [qn, sources] of collectUrlPrefillSourcesByScreenQn(features)) {
    const urlSources = sources.filter((source) => !source.viaDrawer);
    if (urlSources.length === 0) continue;
    result.set(qn, new Set(urlSources.flatMap((source) => rowFieldExtractorKeys(source.params))));
  }
  for (const [qn, names] of collectRedirectPrefillFieldsByScreenQn(features)) {
    result.set(qn, new Set([...(result.get(qn) ?? []), ...names]));
  }
  return result;
}

// An actionForm whose `redirect` sets `handOff` writes its `searchParams` into the target form's
// URL, so the target may prefill the same-named fields (a multi-step form hands the checked value
// to its next step). Opt-in: other redirects with searchParams grant no URL prefill.
function collectRedirectPrefillFieldsByScreenQn(
  features: readonly FeatureDefinition[],
): Map<string, Set<string>> {
  const screensByShortId = collectScreensByShortId(features);
  const result = new Map<string, Set<string>>();
  const screens = features.flatMap((feature) => Object.values(feature.screens));
  for (const screen of screens) {
    if (screen.type !== "actionForm") continue;
    const handOff = handOffRedirectOf(screen);
    if (handOff === undefined) continue;
    const target = findScreenEntryForNavTarget(screensByShortId, handOff.screen);
    if (target?.screen.type !== "actionForm") continue;
    const qn = qualifyEntityName(target.featureName, "screen", target.shortId);
    result.set(qn, new Set([...(result.get(qn) ?? []), ...handOff.paramNames]));
  }
  return result;
}

function handOffRedirectOf(
  screen: ActionFormScreenDefinition,
): { screen: string; paramNames: string[] } | undefined {
  const { redirect } = screen;
  if (typeof redirect !== "object" || redirect.handOff !== true) return undefined;
  if (redirect.searchParams === undefined) return undefined; // boot rejects handOff without searchParams in screens-actions
  return { screen: redirect.screen, paramNames: Object.keys(redirect.searchParams) };
}

type ScreenEntry = {
  readonly featureName: string;
  readonly shortId: string;
  readonly screen: ScreenDefinition;
};

// A form screen absent from the map accepts no URL prefill.
export function collectUrlPrefillSourcesByScreenQn(
  features: readonly FeatureDefinition[],
): Map<string, NavigateParamsSource[]> {
  const screensByShortId = collectScreensByShortId(features);
  const detailScreenByEntity = firstDetailScreenByEntity(features);
  const result = new Map<string, NavigateParamsSource[]>();
  for (const feature of features) {
    for (const [screenId, screen] of Object.entries(feature.screens)) {
      const sourceLabel = `${screenPlace(feature.name, screenId)} (${screen.type}) navigate action`;
      for (const source of navigateParamsSources(screen, sourceLabel)) {
        const qn = prefilledScreenQn(source, screensByShortId, detailScreenByEntity);
        if (qn !== undefined) result.getOrInsertComputed(qn, () => []).push(source);
      }
    }
  }
  return result;
}

function firstDetailScreenByEntity(
  features: readonly FeatureDefinition[],
): Map<string, ScreenEntry> {
  const result = new Map<string, ScreenEntry>();
  for (const feature of features) {
    for (const [shortId, screen] of Object.entries(feature.screens)) {
      if (screen.detailFor === undefined) continue;
      result.getOrInsertComputed(screen.detailFor, () => ({
        featureName: feature.name,
        shortId,
        screen,
      }));
    }
  }
  return result;
}

function prefilledScreenQn(
  source: NavigateParamsSource,
  screensByShortId: ReturnType<typeof collectScreensByShortId>,
  detailScreenByEntity: ReadonlyMap<string, ScreenEntry>,
): string | undefined {
  // Runtime resolution: a bare screen id matches the first feature registering it
  // (create-app's router), a screen QN the screen of exactly that feature; an entity
  // target opens its detailFor screen with an id.
  let target: ScreenEntry | undefined;
  if (source.entity !== undefined) target = detailScreenByEntity.get(source.entity);
  else if (source.screen !== undefined) {
    target = findScreenEntryForNavTarget(screensByShortId, source.screen);
  }
  if (target === undefined) return undefined;
  const explicitEntityId =
    source.entity !== undefined ? (source.entityId ?? "id") : source.entityId;
  const readsPrefill = readsNavigateParamsAsFormPrefill(
    target.screen,
    explicitEntityId,
    source.sourceScreenEntity,
  );
  return readsPrefill ? qualifyEntityName(target.featureName, "screen", target.shortId) : undefined;
}

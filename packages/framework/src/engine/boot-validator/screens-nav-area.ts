import type { NavDefinition } from "@cosmicdrift/kumiko-types/nav";
import { qualifyEntityName } from "../qualified-name.ts";
import { explicitListScreenId, resolveNavParentScreen, screenShortId } from "../screen-helpers.ts";
import type { FeatureDefinition } from "../types/index.ts";
import type { ScreenDefinition } from "../types/screen.ts";
import { bootRuleError } from "./boot-rule.ts";
import { screenPlace } from "./place.ts";
import type { ScreenValidationContext } from "./screens-kind-shared.ts";
import { LIST_SCREEN_RULES } from "./screens-lists-rules.ts";
import { resolveScreenTargetQn, type ScreenSite } from "./screens-nav-targets.ts";

type NavAreaIndex = {
  readonly anyNavRegistered: boolean;
  // nav.screen is a full QN (cross-feature): every screen QN a standalone
  // r.nav() entry or one of its actions points at.
  readonly navTargetQns: ReadonlySet<string>;
  readonly allScreens: readonly ScreenDefinition[];
};

// validateScreenHasNavArea runs once per screen; the index is built once per
// featureMap (immutable during boot) instead of re-scanning every feature each call.
const navAreaIndexByFeatureMap = new WeakMap<
  ReadonlyMap<string, FeatureDefinition>,
  NavAreaIndex
>();

function navTargetScreenQns(nav: NavDefinition): readonly string[] {
  return [nav.screen, nav.createAction?.screen, ...(nav.actions ?? []).map((a) => a.screen)].filter(
    (qn): qn is string => qn !== undefined,
  );
}

// A screen embedded as a dashboard panel is reached through that dashboard.
function dashboardPanelScreenQns(feature: FeatureDefinition): readonly string[] {
  return Object.values(feature.screens)
    .flatMap((screen) => (screen.type === "dashboard" ? screen.panels : []))
    .flatMap((panel) => (panel.kind === "screen" ? [panel.screen, panel.fallback] : []))
    .filter((ref): ref is string => ref !== undefined)
    .map((ref) => resolveScreenTargetQn(feature.name, ref));
}

function getNavAreaIndex(featureMap: ReadonlyMap<string, FeatureDefinition>): NavAreaIndex {
  const cached = navAreaIndexByFeatureMap.get(featureMap);
  if (cached !== undefined) return cached;
  const features = [...featureMap.values()];
  const navs = features.flatMap((feature) => Object.values(feature.navs));
  const index: NavAreaIndex = {
    anyNavRegistered: navs.length > 0,
    navTargetQns: new Set([
      ...features.flatMap(dashboardPanelScreenQns),
      ...navs.flatMap(navTargetScreenQns),
    ]),
    allScreens: features.flatMap((feature) => Object.values(feature.screens)),
  };
  navAreaIndexByFeatureMap.set(featureMap, index);
  return index;
}

// resolveNavParentScreen falls back to a heuristic when the explicit
// listScreenId matches no screen, so a typo would silently get the guess.
export function validateExplicitListScreenExists(
  ctx: ScreenValidationContext,
  site: ScreenSite,
  screen: ScreenDefinition,
): void {
  const { featureName, screenId } = site;
  const listScreenId = explicitListScreenId(screen);
  // skip: no explicit listScreenId, the nav heuristic applies and there is nothing to validate
  if (listScreenId === undefined) return;
  const shortId = screenShortId(listScreenId);
  // skip: the explicit listScreenId resolves to a mounted screen
  if (ctx.screensByShortId.has(shortId)) return;
  throw bootRuleError(LIST_SCREEN_RULES.listScreenIdUnresolved, {
    message:
      `${screenPlace(featureName, screenId)} (${screen.type}) listScreenId "${listScreenId}" ` +
      `matches no mounted screen — fix the id or mount the list screen.`,
  });
}

// Every screen must resolve nav via `nav`, `r.nav()`, a parent list, or
// `dormant: true`. Skipped when the composed set has no nav entries at all.
export function validateScreenHasNavArea(
  ctx: ScreenValidationContext,
  site: ScreenSite,
  screen: ScreenDefinition,
): void {
  const { screenId } = site;
  // skip: the screen already declares its own nav entry.
  if (screen.nav !== undefined) return;
  // skip: explicitly opted out via `dormant: true`.
  if (screen.dormant === true) return;
  const { anyNavRegistered, navTargetQns, allScreens } = getNavAreaIndex(ctx.featureMap);
  // skip: no nav entries exist anywhere in the composed set — a feature/
  // recipe/test fixture booted without an app shell, not an omission.
  if (!anyNavRegistered) return;
  const targetQn = qualifyEntityName(ctx.feature.name, "screen", screenId);
  // skip: a standalone r.nav() elsewhere already points at this screen.
  if (navTargetQns.has(targetQn)) return;
  // skip: resolves to a parent list via listScreenId/rowAction-target/same-entity.
  if (resolveNavParentScreen(allScreens, screen, (s) => s.id) !== undefined) return;
  throw bootRuleError(LIST_SCREEN_RULES.screenNoNavEntry, {
    message:
      `[Feature ${ctx.feature.name}] Screen "${targetQn}" has no nav entry and no resolvable list — ` +
      `declare listScreenId (or a rowAction/toolbarAction navigate target from a list screen), add ` +
      `a standalone r.nav() pointing at it, or set dormant: true if it's intentionally reachable ` +
      `only via a direct link/redirect or a consuming app's own r.nav().`,
  });
}

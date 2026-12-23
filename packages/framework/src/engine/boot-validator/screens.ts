// Screen validation entry point; the per-kind validators live in the screens-kind-*.ts siblings.

import type { ConfigKeyDefinition } from "@cosmicdrift/kumiko-types/config";
import { qualifyEntityName } from "../qualified-name.ts";
import type { ScreenKind, ScreenOfKind } from "../screen-kind.ts";
import type { FeatureDefinition } from "../types/index.ts";
import type {
  ActionFormScreenDefinition,
  CustomScreenDefinition,
  DashboardScreenDefinition,
  ScreenDefinition,
} from "../types/screen.ts";
import { bootRuleError } from "./boot-rule.ts";
import { validateEnumOptionLabelSources } from "./enum-option-label-source.ts";
import { validateDashboardScreen } from "./screens-dashboard.ts";
import { validateDashboardActions } from "./screens-dashboard-actions.ts";
import { validateDashboardRecordBinding } from "./screens-dashboard-url-inputs.ts";
import { validateInlineFormScreen } from "./screens-forms.ts";
import { validateConfigEditScreen } from "./screens-kind-config-edit.ts";
import { validateEntityEditScreen } from "./screens-kind-entity-edit.ts";
import { validateEntityListScreen } from "./screens-kind-entity-list.ts";
import { validateProjectionDetailScreen } from "./screens-kind-projection-detail.ts";
import { validateProjectionListScreen } from "./screens-kind-projection-list.ts";
import { validateSecretMintScreen } from "./screens-kind-secret-mint.ts";
import {
  rejectProjectionDetailOnlyCardsOptions,
  type ScreenValidationContext,
} from "./screens-kind-shared.ts";
import { validateTimelineScreen } from "./screens-kind-timeline.ts";
import { listActionSite, validateListActionTargets } from "./screens-list-actions.ts";
import { validateExplicitListScreenExists, validateScreenHasNavArea } from "./screens-nav-area.ts";
import { type ScreenSite, screenSite } from "./screens-nav-targets.ts";
import { SCREEN_RULES } from "./screens-rules.ts";
import { validateScreenVisibleWhen } from "./screens-visible-when.ts";

export { validateActionFieldRefs } from "./screens-action-field-refs.ts";
export { validateActionHasIcon } from "./screens-actions.ts";
export { validateDashboardScreenPanel } from "./screens-dashboard-embedded.ts";
export { validateDashboardCustomPanel } from "./screens-dashboard-panels.ts";
export { validateColumnRendererForm } from "./screens-lists.ts";
export { resolveScreenTargetQn, validateScreenShortIdCollisions } from "./screens-nav-targets.ts";
export {
  readsNavigateParamsAsFormPrefill,
  rowFieldExtractorKeys,
  validateDrawerPrefillKeys,
} from "./screens-prefill.ts";

type ScreenKindValidators = {
  readonly [K in ScreenKind]: (
    ctx: ScreenValidationContext,
    site: ScreenSite<K>,
    screen: ScreenOfKind[K],
  ) => void;
};

function validateCustomScreen(
  ctx: ScreenValidationContext,
  site: ScreenSite,
  screen: CustomScreenDefinition,
): void {
  const { screenId } = site;
  if (!screen.renderer.react && !screen.renderer.native) {
    throw bootRuleError(SCREEN_RULES.customNoComponent, {
      message:
        `[Feature ${ctx.feature.name}] Screen "${screenId}" has type="custom" but the renderer ` +
        `declares neither a react nor a native component — at least one platform must be set.`,
    });
  }
}

function validateDashboardKindScreen(
  ctx: ScreenValidationContext,
  site: ScreenSite<"dashboard">,
  screen: DashboardScreenDefinition,
): void {
  validateDashboardScreen(ctx, site, screen);
  validateDashboardRecordBinding(site, screen);
  validateDashboardActions(ctx, site, screen);
}

function validateActionFormScreen(
  ctx: ScreenValidationContext,
  site: ScreenSite<"actionForm">,
  screen: ActionFormScreenDefinition,
): void {
  rejectProjectionDetailOnlyCardsOptions(site, screen.layout);
  validateInlineFormScreen(ctx, site, screen);
}

const SCREEN_KIND_VALIDATORS: ScreenKindValidators = {
  custom: validateCustomScreen,
  projectionList: validateProjectionListScreen,
  projectionDetail: validateProjectionDetailScreen,
  dashboard: validateDashboardKindScreen,
  timeline: validateTimelineScreen,
  configEdit: validateConfigEditScreen,
  actionForm: validateActionFormScreen,
  secretMint: validateSecretMintScreen,
  // secretsEdit is generator-only (buildConfigFeatureSchema) — never authored
  // via r.screen, so feature.screens never actually carries one.
  secretsEdit: () => {},
  entityList: validateEntityListScreen,
  entityEdit: validateEntityEditScreen,
};

function validateScreenOfKind<K extends ScreenKind>(
  ctx: ScreenValidationContext,
  site: ScreenSite<K>,
  screen: ScreenOfKind[K],
): void {
  SCREEN_KIND_VALIDATORS[site.screenKind](ctx, site, screen);
}

// Only reachable by casting past ScreenDefinition; without this the table
// lookup would surface as a TypeError instead of a boot error.
function rejectUnknownScreenKind(site: ScreenSite, screen: ScreenDefinition): void {
  const { featureName, screenId } = site;
  if (!Object.hasOwn(SCREEN_KIND_VALIDATORS, screen.type)) {
    throw bootRuleError(SCREEN_RULES.unknownType, {
      message: `[Feature ${featureName}] Screen "${screenId}" has unknown type "${String(
        screen.type,
      )}".`,
    });
  }
}

function validateListEmptyStateAction(
  ctx: ScreenValidationContext,
  site: ScreenSite,
  screen: ScreenDefinition,
): void {
  const { screenId } = site;
  if (
    (screen.type === "entityList" || screen.type === "projectionList") &&
    screen.emptyState?.action !== undefined
  ) {
    validateListActionTargets(
      ctx,
      listActionSite(
        { ...site, screenKind: screen.type },
        undefined,
        `Screen "${screenId}" (${screen.type})`,
      ),
      screen.emptyState.action,
      { actionLabel: "emptyState action" },
    );
  }
}

// Output of buildAppSchema, which overwrites it — an authored value would be a silent no-op.
function rejectAuthoredUrlPrefillFields(site: ScreenSite, screen: ScreenDefinition): void {
  if (
    (screen.type === "entityEdit" ||
      screen.type === "actionForm" ||
      screen.type === "secretMint") &&
    screen.urlPrefillFields !== undefined
  ) {
    throw bootRuleError(SCREEN_RULES.urlPrefillFieldsSet, {
      message:
        `${site.where} sets urlPrefillFields — ` +
        `it is derived from navigate params by buildAppSchema; declare params on the navigating action instead.`,
    });
  }
}

function rejectSubmitPrefilledOutsideForms(site: ScreenSite, screen: ScreenDefinition): void {
  if (
    screen.type !== "actionForm" &&
    screen.type !== "secretMint" &&
    "submitPrefilled" in screen &&
    screen.submitPrefilled !== undefined
  ) {
    throw bootRuleError(SCREEN_RULES.submitPrefilledUnsupported, {
      message:
        `${site.where} sets submitPrefilled — ` +
        `only actionForm and secretMint screens support it. Remove it.`,
    });
  }
}

function validateScreenPrelude(
  ctx: ScreenValidationContext,
  site: ScreenSite,
  screen: ScreenDefinition,
): void {
  const { screenId } = site;
  const featureName = ctx.feature.name;
  validateExplicitListScreenExists(ctx, site, screen);
  validateListEmptyStateAction(ctx, site, screen);
  rejectAuthoredUrlPrefillFields(site, screen);
  rejectSubmitPrefilledOutsideForms(site, screen);
  validateScreenHasNavArea(ctx, site, screen);
  validateScreenVisibleWhen(ctx, site, screen);
  validateEnumOptionLabelSources(featureName, screenId, screen, ctx.featureMap);
}

export function validateScreens(
  feature: FeatureDefinition,
  featureMap: ReadonlyMap<string, FeatureDefinition>,
  allWriteHandlerQns: ReadonlySet<string>,
  allScreenQns: ReadonlySet<string>,
  configKeyDefsByQn: ReadonlyMap<string, ConfigKeyDefinition>,
  screensByShortId: ReadonlyMap<
    string,
    ReadonlyArray<{ readonly featureName: string; readonly screen: ScreenDefinition }>
  >,
  detailForScreens: ReadonlyMap<
    string,
    { readonly featureName: string; readonly screen: ScreenDefinition }
  >,
): void {
  // Navigate targets resolve across features, so the lookups cover the whole app.
  const ctx: ScreenValidationContext = {
    feature,
    featureMap,
    allWriteHandlerQns,
    configKeyDefsByQn,
    allScreenQns,
    navTargetShortIds: screenShortIdsFrom(allScreenQns),
    screensByShortId,
    detailForScreens,
  };
  for (const [screenId, screen] of Object.entries(feature.screens)) {
    const site = screenSite<ScreenKind>(feature.name, screenId, screen.type);
    rejectUnknownScreenKind(site, screen);
    validateScreenPrelude(ctx, site, screen);
    validateScreenOfKind(ctx, site, screen);
  }
}

export function collectScreenQns(features: readonly FeatureDefinition[]): Set<string> {
  const set = new Set<string>();
  for (const f of features) {
    for (const screenId of Object.keys(f.screens)) {
      set.add(qualifyEntityName(f.name, "screen", screenId));
    }
  }
  return set;
}

// Extract bare screen IDs (without the `<feature>:screen:` prefix) from
// qualified QNs for app-wide navigate-target resolution.
// This mirrors the runtime router, which matches bare IDs across features.
export function screenShortIdsFrom(allScreenQns: ReadonlySet<string>): Set<string> {
  const marker = ":screen:";
  const set = new Set<string>();
  for (const qn of allScreenQns) {
    const at = qn.indexOf(marker);
    if (at !== -1) set.add(qn.slice(at + marker.length));
  }
  return set;
}

// Short screen-id → every {featureName, screen} that registers it. The
// runtime router (create-app.tsx) resolves a bare navigate-target short-id by
// scanning ALL features and taking the first match — so two features
// registering the same short-id is a silent routing footgun (whichever
// feature comes first in the app's features[] array always wins, the other
// is unreachable by that id) and a prerequisite for the entityId-check below
// (which target screen it resolves to must be unambiguous).
export function collectScreensByShortId(
  features: readonly FeatureDefinition[],
): Map<string, ReadonlyArray<{ readonly featureName: string; readonly screen: ScreenDefinition }>> {
  const map = new Map<
    string,
    Array<{ readonly featureName: string; readonly screen: ScreenDefinition }>
  >();
  for (const f of features) {
    for (const [screenId, screen] of Object.entries(f.screens)) {
      const entries = map.get(screenId) ?? [];
      entries.push({ featureName: f.name, screen });
      map.set(screenId, entries);
    }
  }
  return map;
}

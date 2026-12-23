import { isAboveTabsStepList } from "../screen-helpers.ts";
import type {
  RelatedListToolbarAction,
  RowAction,
  RowActionNavigateBase,
  ScreenDefinition,
} from "../types/screen.ts";
import { bootRuleError } from "./boot-rule.ts";
import { SCREEN_ACTION_RULES } from "./screens-actions-rules.ts";
import type { ScreenValidationContext } from "./screens-kind-shared.ts";
import {
  findScreenEntryForNavTarget,
  type NavigateTargetLookups,
  resolveScreenTargetQn,
  type ScreenSite,
} from "./screens-nav-targets.ts";

export type NavigateSourceScreenType =
  | "dashboard"
  | "timeline"
  | "entityList"
  | "projectionList"
  | "projectionDetail"
  | "entityEdit"
  | "actionForm"
  | "secretMint"
  | "entityList expandableRow";

// A navigate rowAction (or projectionDetail header action, which
// reuses the same RowActionNavigate shape) names its target as either a
// screen (existing) or an entity (new) — exactly one. Shared by all three
// call sites so the mutual-exclusivity check and the entity→detailFor
// resolution don't drift between them.
// Runtime-loose shape: boot still rejects both/neither for untyped schemas;
// authors get the exclusive union via RowActionNavigate.
type RowActionNavigateRuntime = RowActionNavigateBase & {
  readonly screen?: string;
  readonly entity?: string;
};

type NavTargetEntry = { readonly featureName: string; readonly screen: ScreenDefinition };

// The target can be any screen, so this checks the resolved target's
// sections, not the host's.
export function validateRowActionNavigateTab(
  where: string,
  tab: string | undefined,
  target: NavTargetEntry | undefined,
): void {
  // skip: no tab declared — nothing to check against the target's sections
  if (tab === undefined) return;
  if (target === undefined) {
    throw bootRuleError(SCREEN_ACTION_RULES.navigateTabTargetUnresolved, {
      message: `${where} sets tab "${tab}", but its navigate-target could not be resolved to a screen. Point the navigate-target at a registered screen.`,
    });
  }
  if (target.screen.type !== "projectionDetail" || target.screen.layout.mode !== "tabs") {
    throw bootRuleError(SCREEN_ACTION_RULES.navigateTabTargetNotTabbed, {
      message:
        `${where} sets tab "${tab}", but navigate-target screen "${target.screen.id}" is not a ` +
        `projectionDetail with layout.mode "tabs" — only those read the tab param. Remove the tab or navigate to a projectionDetail screen with layout.mode "tabs".`,
    });
  }
  const sectionIds = target.screen.layout.sections
    .map((section) => section.id)
    .filter((id): id is string => id !== undefined);
  if (!sectionIds.includes(tab)) {
    throw bootRuleError(SCREEN_ACTION_RULES.navigateTabUnknownSection, {
      message:
        `${where} navigates to tab "${tab}", which is not a section id on target screen ` +
        `"${target.screen.id}". Available: ${sectionIds.join(", ") || "(none)"}.`,
    });
  }
  const tabTarget = target.screen.layout.sections.find((section) => section.id === tab);
  if (tabTarget !== undefined && isAboveTabsStepList(tabTarget)) {
    throw bootRuleError(SCREEN_ACTION_RULES.navigateTabUnknownSection, {
      message:
        `${where} navigates to "${tab}", a stepList with placement "above-tabs" on target screen ` +
        `"${target.screen.id}" that is no tab. Navigate to a tab section id or remove the tab.`,
    });
  }
}

export function resolveRowActionNavigateTarget(
  ctx: ScreenValidationContext,
  site: ScreenSite<NavigateSourceScreenType>,
  actionLabel: string,
  action: RowActionNavigateRuntime,
): NavTargetEntry | undefined {
  const { screenKind: screenType, featureName } = site;
  const where = `${site.where} ${actionLabel} "${action.id}"`;
  if (action.entity !== undefined) {
    assertEntityTargetUsable(where, screenType, action.entity, action);
    const detail = requireDetailScreen(where, action.entity, ctx.detailForScreens);
    validateRowActionNavigateTab(where, action.tab, detail);
    return detail;
  }
  if (action.screen === undefined) {
    throw bootRuleError(SCREEN_ACTION_RULES.navigateTargetNeitherScreenNorEntity, {
      message: `${where} sets neither "screen" nor "entity" — exactly one navigate-target form is required.`,
    });
  }
  const candidateQn = resolveScreenTargetQn(featureName, action.screen);
  if (!ctx.allScreenQns.has(candidateQn) && !ctx.navTargetShortIds.has(action.screen)) {
    if (action.optional === true) return undefined;
    throw bootRuleError(SCREEN_ACTION_RULES.navigateTargetUnresolved, {
      message: `${where} navigate-target "${action.screen}" does not resolve to a registered screen in any feature. Use "<feature>:screen:<id>" of an existing screen.`,
    });
  }
  const target = findScreenEntryForNavTarget(ctx.screensByShortId, action.screen);
  validateRowActionNavigateTab(where, action.tab, target);
  return target;
}

function assertEntityTargetUsable(
  where: string,
  screenType: NavigateSourceScreenType,
  entity: string,
  action: RowActionNavigateRuntime,
): void {
  if (action.screen !== undefined) {
    throw bootRuleError(SCREEN_ACTION_RULES.navigateTargetScreenAndEntity, {
      message: `${where} sets both "screen" and "entity" — exactly one navigate-target form is allowed.`,
    });
  }
  // entityList rows are always a real entity record, so row["id"] is a safe
  // implicit default. Other rows come from an arbitrary query projection: without
  // an entityId, navigation silently opens the detail screen with no entity context.
  if (screenType !== "entityList" && action.entityId === undefined) {
    throw bootRuleError(SCREEN_ACTION_RULES.navigateEntityTargetNeedsEntityId, {
      message:
        `${where} navigate-target entity "${entity}" needs an explicit "entityId" — ${screenType} rows ` +
        `come from a query projection with no guaranteed "id" field.`,
    });
  }
}

function requireDetailScreen(
  where: string,
  entity: string,
  detailForScreens: NavigateTargetLookups["detailForScreens"],
): NavTargetEntry {
  const detail = detailForScreens.get(entity);
  if (detail === undefined) {
    throw bootRuleError(SCREEN_ACTION_RULES.navigateEntityTargetNoDetail, {
      message:
        `${where} navigate-target entity "${entity}" has no screen declaring ` +
        `detailFor: "${entity}". Add detailFor: "${entity}" to a screen or navigate to a screen directly.`,
    });
  }
  return detail;
}

// Only a navigate action that sets `tab` needs the target resolved (to check
// the tab id); plain navigates are validated elsewhere. One place for every
// section-level action site so a new site can't forget the tab check.
export function validateNavigateActionTab(
  ctx: ScreenValidationContext,
  site: ScreenSite<NavigateSourceScreenType>,
  actionLabel: string,
  action: RowAction | RelatedListToolbarAction,
): void {
  // skip: only navigate actions with an explicit tab need target validation
  if (action.kind !== "navigate" || action.tab === undefined) return;
  resolveRowActionNavigateTarget(ctx, site, actionLabel, action);
}

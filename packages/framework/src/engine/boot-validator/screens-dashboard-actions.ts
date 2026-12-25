import type {
  DashboardNavigateAction,
  DashboardScreenDefinition,
  RowAction,
} from "../types/screen.ts";
import { bootRuleError } from "./boot-rule.ts";
import {
  assertWriteHandlerRegistered,
  isRowClickAction,
  validateActionHasIcon,
  validateClientActionName,
  validateDrawerTargetAction,
} from "./screens-actions.ts";
import { SCREEN_ACTION_RULES } from "./screens-actions-rules.ts";
import {
  type DashboardHostScreenKind,
  validateDashboardPanelVisibleWhen,
} from "./screens-dashboard-panel-options.ts";
import { DASHBOARD_RULES } from "./screens-dashboard-rules.ts";
import type { ScreenValidationContext } from "./screens-kind-shared.ts";
import {
  type NavigateTargetLookups,
  resolveScreenTargetQn,
  type ScreenSite,
} from "./screens-nav-targets.ts";
import { validateRowActionNavigateParams } from "./screens-navigate-params.ts";
import { resolveRowActionNavigateTarget } from "./screens-navigate-target.ts";

function validateDashboardHeaderActionIds(
  site: ScreenSite<"dashboard">,
  screen: DashboardScreenDefinition,
): void {
  const headerActionIds = new Set<string>();
  for (const action of screen.headerActions ?? []) {
    if (headerActionIds.has(action.id)) {
      throw bootRuleError(DASHBOARD_RULES.duplicateHeaderActionId, {
        message: `${site.where} headerActions "${action.id}" is declared twice. Give each headerActions entry a unique id.`,
      });
    }
    headerActionIds.add(action.id);
  }
}

function validateDashboardButtons(
  ctx: ScreenValidationContext,
  site: ScreenSite<"dashboard">,
  slot: "headerNavigation" | "emptyStart action",
  actions: readonly DashboardNavigateAction[],
): void {
  const ids = new Set<string>();
  for (const action of actions) {
    const where = `${site.where} ${slot} "${action.id}"`;
    if (ids.has(action.id)) {
      throw bootRuleError(DASHBOARD_RULES.duplicateHeaderNavigationId, {
        message: `${where} is declared twice. Give each ${slot} entry a unique id.`,
      });
    }
    ids.add(action.id);
    if (action.kind === "drawer") {
      validateDrawerTargetAction(ctx, site, "toolbarAction", action);
    } else {
      validateButtonTarget(site, where, action.screen, ctx);
    }
    if (typeof action.disabled === "object") {
      validateDashboardPanelVisibleWhen(`${where} disabled`, action.disabled);
    }
    validateDashboardPanelVisibleWhen(where, action.visibleWhen);
  }
}

function validateButtonTarget(
  site: ScreenSite<"dashboard">,
  where: string,
  screenId: string,
  lookups: NavigateTargetLookups,
): void {
  const targetQn = resolveScreenTargetQn(site.featureName, screenId);
  if (!lookups.allScreenQns.has(targetQn) && !lookups.navTargetShortIds.has(screenId)) {
    throw bootRuleError(SCREEN_ACTION_RULES.navigateTargetUnresolved, {
      message: `${where} navigate-target "${screenId}" does not resolve to a registered screen in any feature. Use "<feature>:screen:<id>" of an existing screen.`,
    });
  }
}

export function validateDashboardActions(
  ctx: ScreenValidationContext,
  site: ScreenSite<"dashboard">,
  screen: DashboardScreenDefinition,
): void {
  validateDashboardHeaderActionIds(site, screen);
  validateDashboardButtons(ctx, site, "headerNavigation", screen.headerNavigation ?? []);
  validateDashboardButtons(ctx, site, "emptyStart action", screen.emptyStart?.actions ?? []);
  validateHeaderRowActions(ctx, site, screen);
}

type HeaderRowActionHost = {
  readonly detailFor?: string | undefined;
  readonly actions?: readonly RowAction[] | undefined;
};

// Header actions run on a bound record (dashboard) or an empty row (timeline) like
// projectionDetail's, minus what needs a drawer host or a record screen to leave.
export function validateHeaderRowActions(
  ctx: ScreenValidationContext,
  site: ScreenSite<DashboardHostScreenKind>,
  screen: HeaderRowActionHost,
): void {
  const { featureName, screenId, screenKind } = site;
  for (const action of screen.actions ?? []) {
    const where = `${site.where} action "${action.id}"`;
    validateActionHasIcon(featureName, screenId, screenKind, "action", action);
    if (isRowClickAction(action)) {
      throw bootRuleError(DASHBOARD_RULES.actionRowClick, {
        message: `${where} sets rowClick: true — a ${screenKind} has no row to click. Remove rowClick.`,
      });
    }
    if (action.kind === "drawer") {
      throw bootRuleError(DASHBOARD_RULES.actionDrawer, {
        message:
          `${where} is a drawer action — a ${screenKind} has no drawer host. Use a navigate, ` +
          `writeHandler or clientAction action.`,
      });
    }
    if (action.kind === "navigate") {
      validateHeaderNavigateAction(ctx, { ...site, screenEntity: screen.detailFor }, action);
      continue;
    }
    if (action.kind === "clientAction") {
      validateClientActionName(site, "action", action);
      continue;
    }
    if (action.redirect !== undefined) {
      throw bootRuleError(DASHBOARD_RULES.actionRedirect, {
        message:
          `${where} sets redirect — a ${screenKind} action stays on the ${screenKind} and refetches ` +
          `after success. Remove redirect.`,
      });
    }
    assertWriteHandlerRegistered(
      featureName,
      `Screen "${screenId}" (${screenKind}) action "${action.id}"`,
      action.handler,
      ctx.allWriteHandlerQns,
    );
  }
}

function validateHeaderNavigateAction(
  ctx: ScreenValidationContext,
  site: ScreenSite<DashboardHostScreenKind> & { readonly screenEntity: string | undefined },
  action: Extract<RowAction, { readonly kind: "navigate" }>,
): void {
  const target = resolveRowActionNavigateTarget(ctx, site, "action", action);
  validateRowActionNavigateParams(site, action, target);
}

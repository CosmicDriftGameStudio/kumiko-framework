import type { ListRowAction, RowAction } from "../types/screen.ts";
import { bootRuleError } from "./boot-rule.ts";
import { featurePlace } from "./place.ts";
import {
  assertWriteHandlerRegistered,
  validateClientActionName,
  validateDrawerTargetAction,
} from "./screens-actions.ts";
import { SCREEN_ACTION_RULES } from "./screens-actions-rules.ts";
import type { ScreenValidationContext } from "./screens-kind-shared.ts";
import { LIST_SCREEN_RULES } from "./screens-lists-rules.ts";
import type { ScreenSite } from "./screens-nav-targets.ts";
import { validateRowActionNavigateParams } from "./screens-navigate-params.ts";
import {
  type NavigateSourceScreenType,
  resolveRowActionNavigateTarget,
} from "./screens-navigate-target.ts";
import { rejectRedirectOnListRowAction } from "./screens-redirect.ts";

export type ListActionSite = ScreenSite<NavigateSourceScreenType> & {
  readonly screenEntity: string | undefined;
  // Message prefix without the feature; may name the section that holds the list.
  readonly listWhere: string;
  // `listWhere` with the feature in front.
  readonly listPlace: string;
};

export function listActionSite(
  site: ScreenSite<NavigateSourceScreenType>,
  screenEntity: string | undefined,
  listWhere: string,
): ListActionSite {
  const listPlace = `${featurePlace(site.featureName)} ${listWhere}`;
  return { ...site, screenEntity, listWhere, listPlace };
}

// An empty list has no row, so params resolve against an empty record.
function rejectEmptyStateActionParams(site: ListActionSite, action: ListRowAction): void {
  const params = action.kind === "navigate" || action.kind === "drawer" ? action.params : undefined;
  if (params !== undefined) {
    throw bootRuleError(LIST_SCREEN_RULES.emptyStateActionParams, {
      message:
        `${site.listPlace} emptyState action "${action.id}" sets params — an empty list ` +
        `has no row to read them from, so they would resolve against an empty record. Remove the params.`,
    });
  }
}

type NavigateTargetCheck = (
  action: Extract<RowAction, { readonly kind: "navigate" }>,
  target: ReturnType<typeof resolveRowActionNavigateTarget>,
) => void;

// The renderer fills row["id"] in by itself only on an entityList opening its own entityEdit form.
// Elsewhere a missing entityId opens the page without its record, or the form as "create".
function rejectRecordScreenWithoutEntityId(
  site: ListActionSite,
  action: Extract<RowAction, { readonly kind: "navigate" }>,
  target: ReturnType<typeof resolveRowActionNavigateTarget>,
): void {
  // skip: an entity target, a named record, or params that prefill a create form
  if (action.screen === undefined || action.entityId !== undefined || action.params !== undefined)
    return;
  const screen = target?.screen;
  const getsRowIdByItself = (entity: string) =>
    site.screenKind === "entityList" && entity === site.screenEntity;
  const needsRecord =
    screen?.type === "projectionDetail" ||
    (screen?.type === "entityEdit" && !getsRowIdByItself(screen.entity));
  // skip: the target opens without a record
  if (!needsRecord || screen.singleton === true) return;
  throw bootRuleError(SCREEN_ACTION_RULES.navigateRecordScreenNeedsEntityId, {
    message:
      `${site.listPlace} rowAction "${action.id}" opens "${action.screen}" (${screen.type}) without saying ` +
      `for which record. Set entityId to the row field holding the record's id, usually "id".`,
  });
}

// Target checks shared by list/related-list rowActions and emptyState.action:
// navigate target + params, drawer target, write-handler registration.
export function validateListActionTargets(
  ctx: ScreenValidationContext,
  site: ListActionSite,
  action: ListRowAction,
  options: {
    readonly actionLabel: "rowAction" | "emptyState action";
    readonly onNavigateTarget?: NavigateTargetCheck;
  },
): void {
  const { actionLabel, onNavigateTarget } = options;
  rejectRedirectOnListRowAction(site, action);
  if (actionLabel === "emptyState action") rejectEmptyStateActionParams(site, action);
  validateRowActionTarget(ctx, site, action, {
    actionLabel,
    paramsLabel: actionLabel,
    onNavigateTarget: (navigateAction, target) => {
      onNavigateTarget?.(navigateAction, target);
      if (actionLabel === "rowAction")
        rejectRecordScreenWithoutEntityId(site, navigateAction, target);
    },
  });
}

// Header actions have always reported navigate-params errors under the
// "rowAction" label, which validateRowActionNavigateParams only knows in list
// labels — hence paramsLabel apart from actionLabel.
export function validateRowActionTarget(
  ctx: ScreenValidationContext,
  site: ListActionSite,
  action: ListRowAction,
  options: {
    readonly actionLabel: "rowAction" | "emptyState action" | "action";
    readonly paramsLabel: "rowAction" | "emptyState action";
    readonly onNavigateTarget?: NavigateTargetCheck | undefined;
  },
): void {
  const { actionLabel, paramsLabel, onNavigateTarget } = options;
  if (action.kind === "navigate") {
    const target = resolveRowActionNavigateTarget(ctx, site, actionLabel, action);
    onNavigateTarget?.(action, target);
    validateRowActionNavigateParams(site, action, target, paramsLabel);
  } else if (action.kind === "drawer") {
    validateDrawerTargetAction(ctx, site, actionLabel, action);
  } else if (action.kind === "clientAction") {
    validateClientActionName(site, actionLabel, action);
  } else if (action.kind !== "download") {
    // A download row action names a query, not a write handler; its query ref is checked with the other query refs.
    assertWriteHandlerRegistered(
      site.featureName,
      `${site.listWhere} ${actionLabel} "${action.id}"`,
      action.handler,
      ctx.allWriteHandlerQns,
    );
  }
}

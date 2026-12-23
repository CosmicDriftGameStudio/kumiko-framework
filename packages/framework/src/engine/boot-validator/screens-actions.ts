import { resolveActionIcon } from "@cosmicdrift/kumiko-types/action-icon";
import { ACTION_INTENTS } from "@cosmicdrift/kumiko-types/action-intent";
import { type IconKey, NAV_ICON_KEYS } from "@cosmicdrift/kumiko-types/nav-icon";
import { isOneOf } from "@cosmicdrift/kumiko-types/type-guards";
import { compareByCodepoint } from "../../utils/compare.ts";
import { isKebabSegment } from "../qualified-name.ts";
import type { FeatureDefinition } from "../types/index.ts";
import type {
  ListRowAction,
  ProjectionDetailScreenDefinition,
  RowAction,
  RowFieldExtractor,
  ScreenDefinition,
} from "../types/screen.ts";
import { bootRuleError } from "./boot-rule.ts";
import { screenPlace } from "./place.ts";
import { SCREEN_ACTION_RULES } from "./screens-actions-rules.ts";
import type { ScreenValidationContext } from "./screens-kind-shared.ts";
import type { ScreenSite } from "./screens-nav-targets.ts";
import { validateDrawerPrefillKeys } from "./screens-prefill.ts";

export function isRowClickAction(action: ListRowAction): boolean {
  return isNavigateOrDrawer(action) && action.rowClick === true;
}

type NavigateOrDrawerAction = Extract<ListRowAction, { readonly kind: "navigate" | "drawer" }>;

function isNavigateOrDrawer(action: ListRowAction): action is NavigateOrDrawerAction {
  return action.kind === "navigate" || action.kind === "drawer";
}

// entityList and projectionList both allow a rowAction to double as the
// row-body click target (rowClick: true) — at most one per
// screen, or the renderer can't tell which one should fire.
export function validateAtMostOneRowClick(
  site: ScreenSite<"entityList" | "projectionList">,
  rowActions: readonly ListRowAction[],
): void {
  const { where } = site;
  const withoutRowClick = rowActions
    .filter(isNavigateOrDrawer)
    .filter((action) => !isRowClickAction(action));
  const orphan = withoutRowClick.find((action) => action.inMenu === false);
  if (orphan !== undefined) {
    throw bootRuleError(SCREEN_ACTION_RULES.inMenuFalseNeedsRowClick, {
      message: `${where} rowAction "${orphan.id}" sets inMenu: false without rowClick: true, so no control would trigger it. Set rowClick: true or remove inMenu.`,
    });
  }
  const uselessInMenu = withoutRowClick.find((action) => action.inMenu === true);
  if (uselessInMenu !== undefined) {
    throw bootRuleError(SCREEN_ACTION_RULES.inMenuTrueWithoutRowClick, {
      message: `${where} rowAction "${uselessInMenu.id}" sets inMenu: true without rowClick: true — it already sits in the menu. Set rowClick: true or remove inMenu.`,
    });
  }
  const rowClickCount = rowActions.filter(isRowClickAction).length;
  if (rowClickCount > 1) {
    throw bootRuleError(SCREEN_ACTION_RULES.rowClickAtMostOne, {
      message:
        `${where} has ${rowClickCount} ` +
        "rowActions marked rowClick:true — at most one may fire on a row-body click. Mark at most one rowAction with rowClick: true.",
    });
  }
}

// every action rendered in a Card title row (screen-level
// `actions`, section-level `actions`, `emptyState.action`) must draw an
// icon — declared or id-derived (resolveActionIcon, same resolver the
// renderer uses). Uncovered here: entityList/projectionList rowActions —
// those render inside a DataTable row, not a Card title row, so they keep
// today's "icon optional" behavior.
//
// Registration check (not just "resolved is not undefined"): action.icon is
// typed IconKey, a closed union — but that only protects call sites this
// repo's own typecheck actually covers (samples and external consumers
// aren't in that project graph). The renderer's actionIconFor
// (renderer/src/web/primitives/index.tsx) already falls back to "no icon"
// for an unregistered key instead of crashing — this check makes the same
// gap fail loudly at boot instead of silently at render.
function isRegisteredIcon(icon: IconKey): boolean {
  return isOneOf(NAV_ICON_KEYS, icon);
}

// Same boundary reasoning as isRegisteredIcon: the type guards authored TS, this guards JS/JSON input.
export function validateActionIntent(
  where: string,
  action: { readonly id: string; readonly intent?: unknown },
): void {
  if (action.intent === undefined || isOneOf(ACTION_INTENTS, action.intent)) return;
  throw bootRuleError(SCREEN_ACTION_RULES.actionIntentInvalid, {
    message: `${where} action "${action.id}" has intent "${String(
      action.intent,
    )}" — expected one of ${ACTION_INTENTS.join(", ")}.`,
  });
}

export function validateActionHasIcon(
  featureName: string,
  screenId: string,
  screenType:
    | "projectionDetail"
    | "entityEdit"
    | "entityList"
    | "projectionList"
    | "dashboard"
    | "timeline",
  context: string,
  action: { readonly id: string; readonly icon?: IconKey | false },
): void {
  if (action.icon === false) return;
  const resolved = resolveActionIcon(action.id, action.icon);
  if (resolved === undefined || !isRegisteredIcon(resolved)) {
    throw bootRuleError(SCREEN_ACTION_RULES.actionIcon, {
      message:
        `${screenPlace(featureName, screenId)} (${screenType}) ${context} "${action.id}" has no ` +
        `resolvable icon — set icon to a key registered in NAV_ICONS, or use an id that resolves one of ` +
        `its kebab segments via the default icon map (resolveActionIcon).`,
    });
  }
}

type DrawerAction = {
  readonly id: string;
  readonly screen: string;
  readonly params?: RowFieldExtractor;
};

type DrawerActionLabel = "toolbarAction" | "rowAction" | "emptyState action" | "action";

// kind:"drawer" resolves same-feature only — unlike navigate/redirect,
// which the runtime router resolves app-wide, the drawer mounts the target
// inline using this feature's schema, so a cross-feature reference could
// never actually render.
export function validateDrawerTargetAction(
  ctx: ScreenValidationContext,
  site: ScreenSite,
  actionLabel: DrawerActionLabel,
  action: DrawerAction,
): void {
  const where = `${site.where} ${actionLabel} "${action.id}"`;
  const target = requireDrawerTarget(where, action.screen, ctx.feature.screens);
  assertDrawerCanMount(where, actionLabel, action.screen, target);
  // skip: a projectionDetail target takes its record from the row id, not from prefill.
  if (target.type !== "actionForm") return;
  // The renderer (mergeSearchParamsIntoInitial) silently drops a prefill key
  // when the target doesn't declare the field, marks it sensitive/password,
  // or doesn't render it in its layout — each would only show up as an empty
  // field at click time.
  // skip: no params extractor — nothing to check against the target's fields.
  if (action.params === undefined) return;
  validateDrawerPrefillKeys(where, "drawer-target", action.screen, target, action.params);
}

function requireDrawerTarget(
  where: string,
  targetId: string,
  screens: FeatureDefinition["screens"],
): ScreenDefinition {
  const target = screens[targetId];
  if (target === undefined) {
    throw bootRuleError(SCREEN_ACTION_RULES.drawerTargetUnresolved, {
      message:
        `${where} ` +
        `drawer-target "${targetId}" does not resolve to a registered screen in this feature. ` +
        `kind:"drawer" only resolves same-feature screens (unlike kind:"navigate", which can target ` +
        `screens in any feature) — the drawer mounts the target inline using this feature's schema. ` +
        `Known screens in this feature: ${
          [...Object.keys(screens)].sort(compareByCodepoint).join(", ") || "(none)"
        }.`,
    });
  }
  return target;
}

// secretMint is intentionally excluded — a one-time secret reveal belongs on
// its own page, not layered in a Drawer above a list.
function assertDrawerCanMount(
  where: string,
  actionLabel: DrawerActionLabel,
  targetId: string,
  target: ScreenDefinition,
): void {
  // A detail needs the clicked record's id: only a row action has one.
  const isRowDetailTarget = target.type === "projectionDetail" && actionLabel === "rowAction";
  // skip: the drawer can mount this target
  if (target.type === "actionForm" || isRowDetailTarget) return;
  throw bootRuleError(SCREEN_ACTION_RULES.drawerTargetNotActionForm, {
    message:
      `${where} ` +
      `drawer-target "${targetId}" is a "${target.type}" screen, not an actionForm` +
      (target.type === "projectionDetail"
        ? " (a projectionDetail opens only from a rowAction). "
        : ". ") +
      `kind:"drawer" mounts an actionForm (or, from a rowAction, a projectionDetail) inside a Drawer widget — point "screen" at one, ` +
      `or use kind:"navigate" for a full-page target.`,
  });
}

function isClientActionName(name: string): boolean {
  const segments = name.split(":");
  return segments.length === 2 && segments.every(isKebabSegment);
}

// A clientAction names a handler a client feature registers
// (ClientFeatureDefinition.clientActions). Nothing server-side can confirm the
// registration, so the shape is the only boot-time check.
export function validateClientActionName(
  site: ScreenSite,
  actionLabel: "rowAction" | "emptyState action" | "action",
  action: Extract<RowAction, { readonly kind: "clientAction" }>,
): void {
  // skip: well-formed name, nothing to reject
  if (isClientActionName(action.action)) return;
  throw bootRuleError(SCREEN_ACTION_RULES.clientActionName, {
    message:
      `${site.where} ${actionLabel} "${action.id}" ` +
      `action "${action.action}" is not a client action name — expected "<feature>:<kebab-name>", ` +
      `e.g. "auth-email-password:request-password-reset".`,
  });
}

function validateFooterActionsAreExclusive(
  site: ScreenSite,
  screen: ProjectionDetailScreenDefinition,
): void {
  const { featureName, screenId } = site;
  const conflicting = (screen.footerActions ?? []).find(
    (id) => id === screen.primaryAction || (screen.inlineActions ?? []).includes(id),
  );
  if (conflicting !== undefined) {
    throw bootRuleError(SCREEN_ACTION_RULES.footerActionConflict, {
      message: `${screenPlace(
        featureName,
        screenId,
      )} (projectionDetail) footerActions "${conflicting}" is also the primaryAction or in inlineActions. Keep it in one place.`,
    });
  }
}

// "edit" is the default edit action, which only exists when detailFor names
// the entity; a typo would otherwise silently fall back to the default header layout.
export function validatePrimaryActionTarget(
  site: ScreenSite,
  screen: ProjectionDetailScreenDefinition,
): void {
  const { featureName, screenId } = site;
  const targets: ReadonlyArray<readonly [option: string, id: string]> = [
    ...(screen.primaryAction !== undefined
      ? [["primaryAction", screen.primaryAction] as const]
      : []),
    ...(screen.inlineActions ?? []).map((id) => ["inlineActions", id] as const),
    ...(screen.footerActions ?? []).map((id) => ["footerActions", id] as const),
  ];
  validateFooterActionsAreExclusive(site, screen);
  const declaredIds = (screen.actions ?? []).map((action) => action.id);
  const editIsAvailable = screen.detailFor !== undefined;
  for (const [option, id] of targets) {
    const isDefaultEdit = editIsAvailable && id === "edit";
    if (declaredIds.includes(id) || isDefaultEdit) continue;
    throw bootRuleError(SCREEN_ACTION_RULES.primaryActionUnknown, {
      message:
        `${screenPlace(featureName, screenId)} (projectionDetail) ${option} "${id}" ` +
        `matches no action — use one of the declared action ids (${
          declaredIds.join(", ") || "none declared"
        })` +
        `${editIsAvailable ? ' or "edit"' : ' ("edit" needs detailFor on this screen)'}.`,
    });
  }
}

export function assertWriteHandlerRegistered(
  featureName: string,
  subject: string,
  handler: string,
  allWriteHandlerQns: ReadonlySet<string>,
): void {
  if (!allWriteHandlerQns.has(handler)) {
    throw bootRuleError(SCREEN_ACTION_RULES.writeHandlerUnregistered, {
      message:
        `[Feature ${featureName}] ${subject} handler "${handler}" ` +
        `is not a registered write-handler. Check the QN spelling (expected ` +
        `"<feature>:write:<short>") and that the handler is declared via r.writeHandler(...).`,
    });
  }
}

import type {
  ActionFormRedirect,
  ActionFormSuccessLink,
  ListRowAction,
  RowAction,
} from "../types/screen.ts";
import { bootRuleError } from "./boot-rule.ts";
import { SCREEN_ACTION_RULES } from "./screens-actions-rules.ts";
import type { ScreenValidationContext } from "./screens-kind-shared.ts";
import {
  findNavTargetEntry,
  type ScreenSite,
  validateScreenNavTarget,
} from "./screens-nav-targets.ts";
import { validateRowActionNavigateTab } from "./screens-navigate-target.ts";

// redirect is either a short screen id (same-feature, e.g. "item-list") or
// a fully-qualified cross-feature QN (`<feature>:screen:<id>`) — the
// renderer strips the latter to the short id when navigating, which the
// nav-router resolves app-wide. The object form carries the same target
// under `screen` plus the payload field `idFrom`.
export function validateRedirectTarget(
  ctx: ScreenValidationContext,
  site: ScreenSite<"actionForm" | "secretMint" | "entityEdit" | "projectionDetail">,
  redirect: string | ActionFormRedirect,
  propertyPath = "redirect",
): void {
  const { screenKind } = site;
  const redirectTarget = typeof redirect === "string" ? redirect : redirect.screen;
  const where = `${site.where} ${propertyPath}`;
  if (typeof redirect !== "string") {
    validateRedirectIdFromShape(where, redirect);
    validateRedirectOnlyWithShape(where, screenKind, redirect);
  }
  validateScreenNavTarget(ctx, site, propertyPath, redirectTarget);
  // skip: the plain string form has no further options
  if (typeof redirect === "string") return;
  if (redirect.idFrom !== undefined) {
    validateRedirectIdFromTarget(where, redirectTarget, ctx.feature.screens[redirectTarget]);
  }
  if (redirect.handOff === true && redirect.searchParams === undefined) {
    throw bootRuleError(SCREEN_ACTION_RULES.redirectHandOffNeedsSearchParams, {
      message:
        `${where}.handOff hands the ` +
        `searchParams values to the target form, but no searchParams are set — add them or drop handOff.`,
    });
  }
  if (redirect.searchParams !== undefined) {
    validateRedirectSearchParams(where, screenKind, redirect.searchParams);
  }
  validateRowActionNavigateTab(
    `${where} "${redirectTarget}"`,
    redirect.tab,
    findNavTargetEntry(ctx.feature, redirectTarget, ctx),
  );
}

function validateRedirectOnlyWithShape(
  where: string,
  screenKind: string,
  redirect: ActionFormRedirect,
): void {
  const { onlyWith } = redirect;
  if (onlyWith === undefined) return;
  if (screenKind !== "actionForm") {
    throw bootRuleError(SCREEN_ACTION_RULES.redirectOnlyWithOnlyActionForm, {
      message: `${where}.onlyWith is only ` + `read for actionForm redirects — remove it.`,
    });
  }
  if (typeof onlyWith !== "string" || onlyWith.trim() === "") {
    throw bootRuleError(SCREEN_ACTION_RULES.redirectOnlyWithEmpty, {
      message:
        `${where}.onlyWith is empty or not a string — ` +
        `name the success-payload field that must be set for the redirect, or drop onlyWith.`,
    });
  }
  if (onlyWith.trim() !== onlyWith) {
    throw bootRuleError(SCREEN_ACTION_RULES.redirectOnlyWithWhitespace, {
      message: `${where}.onlyWith "${onlyWith}" has leading or trailing whitespace — remove it.`,
    });
  }
}

function validateRedirectIdFromShape(where: string, redirect: ActionFormRedirect): void {
  const { idFrom } = redirect;
  if (idFrom === undefined) return;
  if (typeof idFrom !== "string" || idFrom.trim() === "") {
    throw bootRuleError(SCREEN_ACTION_RULES.redirectIdFromEmpty, {
      message:
        `${where}.idFrom is empty or not a string — ` +
        `name the success-payload field carrying the navigation id, or use the plain string ` +
        `redirect form to navigate with the handler's own "id".`,
    });
  }
  // The renderer reads idFrom verbatim (Object.hasOwn), so stray whitespace
  // never matches and the navigation silently lands without an entityId.
  if (idFrom !== idFrom.trim()) {
    throw bootRuleError(SCREEN_ACTION_RULES.redirectIdFromWhitespace, {
      message:
        `${where}.idFrom "${idFrom}" ` +
        `has leading/trailing whitespace — it would never match a payload field. Remove the whitespace from idFrom.`,
    });
  }
}

const ID_CARRYING_SCREEN_TYPES: ReadonlySet<string> = new Set([
  "entityEdit",
  "projectionDetail",
  "custom",
]);

// idFrom only means something to a target that carries a record id; the
// renderer drops it silently otherwise. Cross-feature QN targets can't be
// typed from here and stay unchecked.
function validateRedirectIdFromTarget(
  where: string,
  redirectTarget: string,
  sameFeatureTarget: { type: string } | undefined,
): void {
  // skip: unknown here, or the target can take the id
  if (sameFeatureTarget === undefined || ID_CARRYING_SCREEN_TYPES.has(sameFeatureTarget.type)) {
    return;
  }
  throw bootRuleError(SCREEN_ACTION_RULES.redirectIdFromOnIdlessTarget, {
    message:
      `${where}.idFrom is set but target screen ` +
      `"${redirectTarget}" (${sameFeatureTarget.type}) carries no id — use the plain string form.`,
  });
}

function validateRedirectSearchParams(
  where: string,
  screenKind: string,
  searchParams: Record<string, string>,
): void {
  if (screenKind !== "actionForm") {
    throw bootRuleError(SCREEN_ACTION_RULES.redirectSearchParamsOnlyActionForm, {
      message: `${where}.searchParams is only ` + `read for actionForm redirects — remove it.`,
    });
  }
  for (const [param, field] of Object.entries(searchParams)) {
    if (param.trim() === "" || typeof field !== "string" || field.trim() === "") {
      throw bootRuleError(SCREEN_ACTION_RULES.redirectSearchParamsEmpty, {
        message:
          `${where}.searchParams ` +
          `entry "${param}" has an empty param name or payload field — map each search param name to a success-payload field.`,
      });
    }
  }
}

// A success link without idFrom navigates without an id, so its target must not
// be a record screen (entityEdit/projectionDetail need one).
export function validateIdlessSuccessLink(
  ctx: ScreenValidationContext,
  site: ScreenSite,
  link: ActionFormSuccessLink,
  propertyPath: string,
): void {
  validateScreenNavTarget(ctx, site, propertyPath, link.screen);
  const target = findNavTargetEntry(ctx.feature, link.screen, ctx);
  const targetType = target?.screen.type;
  const where = `${site.where} ${propertyPath}`;
  if (targetType === "entityEdit" || targetType === "projectionDetail") {
    throw bootRuleError(SCREEN_ACTION_RULES.successLinkTargetsRecordScreen, {
      message:
        `${where} targets "${link.screen}" ` +
        `(${targetType}), a record screen — set ${propertyPath}.idFrom to the success-payload field carrying the record id.`,
    });
  }
  validateRowActionNavigateTab(`${where} "${link.screen}"`, link.tab, target);
}

// Only writeHandler actions carry a redirect the renderer follows.
function writeActionRedirect(action: RowAction): string | ActionFormRedirect | undefined {
  if (action.kind === "navigate" || action.kind === "drawer" || action.kind === "clientAction") {
    return undefined;
  }
  return action.redirect;
}

// redirect is only honored on record actions; on list/related-list row
// actions it would be silently dropped, so the author would believe it works.
export function rejectRedirectOnListRowAction(site: ScreenSite, action: ListRowAction): void {
  // skip: a download action has no redirect
  if (action.kind === "download") return;
  // skip: no redirect to drop
  if (writeActionRedirect(action) === undefined) return;
  throw bootRuleError(SCREEN_ACTION_RULES.redirectOnListRowAction, {
    message:
      `${site.where} rowAction "${action.id}" sets redirect — ` +
      `redirect is only honored on record actions (projectionDetail/entityEdit header and section ` +
      `actions) and is ignored on list row actions. Remove it.`,
  });
}

// A writeHandler record action's redirect (projectionDetail/entityEdit
// header and section actions) follows the entityEdit.redirect rule.
export function validateRecordActionRedirect(
  ctx: ScreenValidationContext,
  site: ScreenSite<"projectionDetail" | "entityEdit">,
  action: RowAction,
): void {
  const redirect = writeActionRedirect(action);
  if (redirect !== undefined) {
    validateRedirectTarget(ctx, site, redirect);
  }
}

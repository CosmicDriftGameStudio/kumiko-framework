import {
  fallbackTargets,
  SCREEN_FALLBACK_REASONS,
  type ScreenFallbackByReason,
} from "@cosmicdrift/kumiko-types/screen";
import { isOneOf } from "@cosmicdrift/kumiko-types/type-guards";
import { qualifyEntityName } from "../qualified-name.ts";
import type { ScreenDefinition } from "../types/screen.ts";
import { bootRuleError } from "./boot-rule.ts";
import { SCREEN_ACTION_RULES } from "./screens-actions-rules.ts";
import type { ScreenValidationContext } from "./screens-kind-shared.ts";
import {
  findScreenByQn,
  resolveScreenTargetQn,
  type ScreenSite,
  validateScreenNavTarget,
} from "./screens-nav-targets.ts";

export function validateScreenVisibleWhen(
  ctx: ScreenValidationContext,
  site: ScreenSite,
  screen: ScreenDefinition,
): void {
  const { visibleWhen, fallback } = screen;
  const context = site.where;
  if (visibleWhen === undefined && fallback !== undefined) {
    throw bootRuleError(SCREEN_ACTION_RULES.fallbackWithoutVisibleWhen, {
      message: `${context} declares fallback without visibleWhen. Add visibleWhen or remove fallback.`,
    });
  }
  if (visibleWhen?.query === "" || visibleWhen?.field === "") {
    throw bootRuleError(SCREEN_ACTION_RULES.visibleWhenEmpty, {
      message: `${context} visibleWhen needs a non-empty query and field. Set both visibleWhen.query and visibleWhen.field.`,
    });
  }
  // skip: no fallback declared
  if (fallback === undefined) return;
  if (typeof fallback !== "string") assertFallbackMapShape(context, fallback);
  for (const target of fallbackTargets(fallback)) {
    validateFallbackTarget(ctx, site, target);
  }
}

function validateFallbackTarget(
  ctx: ScreenValidationContext,
  site: ScreenSite,
  target: string,
): void {
  const { feature } = ctx;
  const { screenId, where: context } = site;
  validateScreenNavTarget(ctx, site, "fallback", target);
  const targetQn = resolveScreenTargetQn(feature.name, target);
  if (targetQn === qualifyEntityName(feature.name, "screen", screenId)) {
    throw bootRuleError(SCREEN_ACTION_RULES.fallbackSelf, {
      message: `${context} fallback points at the screen itself. Point fallback at a different screen.`,
    });
  }
  // A gated fallback could hide in turn and chain or cycle (A→B→A); one hop keeps the
  // runtime gate trivially terminating.
  if (findScreenByQn(ctx.featureMap, targetQn)?.visibleWhen !== undefined) {
    throw bootRuleError(SCREEN_ACTION_RULES.fallbackHasVisibleWhen, {
      message: `${context} fallback "${target}" has its own visibleWhen; a fallback must always render.`,
    });
  }
}

function assertFallbackMapShape(context: string, fallback: ScreenFallbackByReason): void {
  const reasons = Object.keys(fallback);
  if (reasons.length === 0) {
    throw bootRuleError(SCREEN_ACTION_RULES.fallbackMapEmpty, {
      message: `${context} fallback map is empty. Set at least one of ${SCREEN_FALLBACK_REASONS.join(
        ", ",
      )} or use a screen id string.`,
    });
  }
  const unknownReason = reasons.find((reason) => !isOneOf(SCREEN_FALLBACK_REASONS, reason));
  if (unknownReason !== undefined) {
    throw bootRuleError(SCREEN_ACTION_RULES.fallbackUnknownReason, {
      message: `${context} fallback has unknown reason "${unknownReason}". Use ${SCREEN_FALLBACK_REASONS.join(
        ", ",
      )}.`,
    });
  }
}

import type { ProjectionDetailScreenDefinition, RowAction } from "../types/screen.ts";
import { bootRuleError } from "./boot-rule.ts";
import { detailGuidanceFieldRefs } from "./query-output-guidance.ts";
import { validateActionHasIcon } from "./screens-actions.ts";
import { PROJECTION_DETAIL_RULES } from "./screens-kind-projection-detail-rules.ts";
import { type ScreenValidationContext, validateRecordHeaderAction } from "./screens-kind-shared.ts";

function validateGuidanceAction(
  ctx: ScreenValidationContext,
  screenId: string,
  screen: ProjectionDetailScreenDefinition,
  block: "banner" | "steps",
  action: RowAction,
): void {
  const featureName = ctx.feature.name;
  validateActionHasIcon(featureName, screenId, "projectionDetail", `${block} action`, action);
  validateRecordHeaderAction(ctx, screenId, "projectionDetail", screen.detailFor, action);
  if (action.showOnTabs !== undefined) {
    throw bootRuleError(PROJECTION_DETAIL_RULES.guidanceActionShowOnTabs, {
      message:
        `[Feature ${featureName}] Screen "${screenId}" (projectionDetail) ${block} action ` +
        `"${action.id}" sets showOnTabs — ${block} actions sit outside the tabs. Remove showOnTabs.`,
    });
  }
}

function validateStepsPlacement(
  ctx: ScreenValidationContext,
  screenId: string,
  screen: ProjectionDetailScreenDefinition,
): void {
  const tab = screen.steps?.placement?.tab;
  if (tab === undefined) return;
  const problem =
    screen.layout.mode !== "tabs"
      ? 'needs layout.mode "tabs"'
      : !screen.layout.sections.some((section) => section.id === tab)
        ? `names tab "${tab}", which is not a section id on this screen`
        : screen.progress?.placement === "beside-steps"
          ? 'excludes progress.placement "beside-steps"'
          : undefined;
  if (problem === undefined) return;
  throw bootRuleError(PROJECTION_DETAIL_RULES.presentationOptionInvalid, {
    message: `[Feature ${ctx.feature.name}] Screen "${screenId}" (projectionDetail) steps.placement ${problem}.`,
  });
}

function validateGuidanceOptions(
  ctx: ScreenValidationContext,
  screenId: string,
  screen: ProjectionDetailScreenDefinition,
): void {
  if (screen.progress?.placement === "beside-steps" && screen.steps === undefined) {
    throw bootRuleError(PROJECTION_DETAIL_RULES.progressBesideStepsWithoutSteps, {
      message:
        `[Feature ${ctx.feature.name}] Screen "${screenId}" (projectionDetail) sets progress.placement ` +
        `"beside-steps" without steps. Add steps or remove the placement.`,
    });
  }
  if (screen.summary?.placement === "after-metrics" && (screen.metrics?.length ?? 0) === 0) {
    throw bootRuleError(PROJECTION_DETAIL_RULES.summaryAfterMetricsWithoutMetrics, {
      message:
        `[Feature ${ctx.feature.name}] Screen "${screenId}" (projectionDetail) sets summary.placement ` +
        `"after-metrics" without metrics. Add metrics or remove the placement.`,
    });
  }
  validateStepsPlacement(ctx, screenId, screen);
  const narrowLimit = screen.steps?.narrowLimit;
  if (narrowLimit !== undefined && (!Number.isInteger(narrowLimit) || narrowLimit < 1)) {
    throw bootRuleError(PROJECTION_DETAIL_RULES.stepsNarrowLimitInvalid, {
      message:
        `[Feature ${ctx.feature.name}] Screen "${screenId}" (projectionDetail) sets steps.narrowLimit ` +
        `"${String(narrowLimit)}", which is not a positive integer. Set a whole number of at least 1.`,
    });
  }
}

// Field existence is pinned against the query's outputSchema in query-output-columns.ts.
export function validateProjectionDetailGuidance(
  ctx: ScreenValidationContext,
  screenId: string,
  screen: ProjectionDetailScreenDefinition,
): void {
  for (const { option, field } of detailGuidanceFieldRefs(screen)) {
    if (field.trim().length === 0) {
      throw bootRuleError(PROJECTION_DETAIL_RULES.guidanceFieldEmpty, {
        message:
          `[Feature ${ctx.feature.name}] Screen "${screenId}" (projectionDetail) sets ${option} to ` +
          `an empty string. Name a query output field or remove the block.`,
      });
    }
  }
  validateGuidanceOptions(ctx, screenId, screen);
  for (const action of screen.banner?.actions ?? []) {
    validateGuidanceAction(ctx, screenId, screen, "banner", action);
  }
  for (const action of screen.steps?.actions ?? []) {
    validateGuidanceAction(ctx, screenId, screen, "steps", action);
  }
}

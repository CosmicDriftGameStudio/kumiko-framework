import type { ProjectionDetailScreenDefinition, RowAction } from "../types/screen.ts";
import { bootRuleError } from "./boot-rule.ts";
import { detailGuidanceFieldRefs } from "./query-output-guidance.ts";
import { validateActionHasIcon } from "./screens-actions.ts";
import { PROJECTION_DETAIL_RULES } from "./screens-kind-projection-detail-rules.ts";
import { type ScreenValidationContext, validateRecordHeaderAction } from "./screens-kind-shared.ts";
import type { ScreenSite } from "./screens-nav-targets.ts";

function validateGuidanceAction(
  ctx: ScreenValidationContext,
  site: ScreenSite<"projectionDetail">,
  screen: ProjectionDetailScreenDefinition,
  { block, action }: { block: "banner" | "steps" | "nextStep"; action: RowAction },
): void {
  const { screenId } = site;
  const featureName = ctx.feature.name;
  validateActionHasIcon(featureName, screenId, "projectionDetail", `${block} action`, action);
  validateRecordHeaderAction(ctx, site, screen.detailFor, action);
  if (action.showOnTabs !== undefined) {
    throw bootRuleError(PROJECTION_DETAIL_RULES.guidanceActionShowOnTabs, {
      message:
        `${site.where} ${block} action ` +
        `"${action.id}" sets showOnTabs — ${block} actions sit outside the tabs. Remove showOnTabs.`,
    });
  }
}

function validateStepsPlacement(
  site: ScreenSite<"projectionDetail">,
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
    message: `${site.where} steps.placement ${problem}.`,
  });
}

function validateGuidanceOptions(
  site: ScreenSite<"projectionDetail">,
  screen: ProjectionDetailScreenDefinition,
): void {
  if (screen.progress?.placement === "beside-steps" && screen.steps === undefined) {
    throw bootRuleError(PROJECTION_DETAIL_RULES.progressBesideStepsWithoutSteps, {
      message:
        `${site.where} sets progress.placement ` +
        `"beside-steps" without steps. Add steps or remove the placement.`,
    });
  }
  if (screen.summary?.placement === "after-metrics" && (screen.metrics?.length ?? 0) === 0) {
    throw bootRuleError(PROJECTION_DETAIL_RULES.summaryAfterMetricsWithoutMetrics, {
      message:
        `${site.where} sets summary.placement ` +
        `"after-metrics" without metrics. Add metrics or remove the placement.`,
    });
  }
  validateStepsPlacement(site, screen);
  const narrowLimit = screen.steps?.narrowLimit;
  if (narrowLimit !== undefined && (!Number.isInteger(narrowLimit) || narrowLimit < 1)) {
    throw bootRuleError(PROJECTION_DETAIL_RULES.stepsNarrowLimitInvalid, {
      message:
        `${site.where} sets steps.narrowLimit ` +
        `"${String(
          narrowLimit,
        )}", which is not a positive integer. Set a whole number of at least 1.`,
    });
  }
}

// Field existence is pinned against the query's outputSchema in query-output-columns.ts.
export function validateProjectionDetailGuidance(
  ctx: ScreenValidationContext,
  site: ScreenSite<"projectionDetail">,
  screen: ProjectionDetailScreenDefinition,
): void {
  for (const { option, field } of detailGuidanceFieldRefs(screen)) {
    if (field.trim().length === 0) {
      throw bootRuleError(PROJECTION_DETAIL_RULES.guidanceFieldEmpty, {
        message:
          `${site.where} sets ${option} to ` +
          `an empty string. Name a query output field or remove the block.`,
      });
    }
  }
  validateGuidanceOptions(site, screen);
  for (const action of screen.banner?.actions ?? []) {
    validateGuidanceAction(ctx, site, screen, { block: "banner", action });
  }
  const nextStepAction = screen.nextStep?.contact?.action;
  if (nextStepAction !== undefined) {
    validateGuidanceAction(ctx, site, screen, { block: "nextStep", action: nextStepAction });
  }
  for (const action of screen.steps?.actions ?? []) {
    validateGuidanceAction(ctx, site, screen, { block: "steps", action });
  }
}

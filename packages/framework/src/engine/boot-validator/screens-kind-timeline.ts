import type { TimelineScreenDefinition } from "../types/screen.ts";
import { bootRuleError } from "./boot-rule.ts";
import { validateDashboardStatGroupPanel, validateHeaderRowActions } from "./screens-dashboard.ts";
import { SCREEN_KIND_RULES } from "./screens-kind-rules.ts";
import { rejectMissingQuery, type ScreenValidationContext } from "./screens-kind-shared.ts";

const WINDOW_PAYLOAD_KEYS: readonly string[] = ["from", "to"];

function validateTimelineFilter(
  featureName: string,
  screenId: string,
  filter: NonNullable<TimelineScreenDefinition["filter"]>,
): void {
  if (filter.payloadKey.trim() === "" || filter.options.length === 0) {
    throw bootRuleError(SCREEN_KIND_RULES.timelineFilterOptionsEmpty, {
      message:
        `[Feature ${featureName}] Screen "${screenId}" (timeline) filter needs a non-empty ` +
        `payloadKey and at least one option.`,
    });
  }
  const seenValues = new Set<string>();
  for (const option of filter.options) {
    if (option.value === "" || seenValues.has(option.value)) {
      throw bootRuleError(SCREEN_KIND_RULES.timelineFilterOptionValueInvalid, {
        message:
          `[Feature ${featureName}] Screen "${screenId}" (timeline) filter option "${option.label}" has ` +
          `${option.value === "" ? "an empty" : `the duplicate`} value "${option.value}" — "" is the built-in "All" chip and values must be unique. Give each option a distinct, non-empty value.`,
      });
    }
    seenValues.add(option.value);
  }
  if (WINDOW_PAYLOAD_KEYS.includes(filter.payloadKey)) {
    throw bootRuleError(SCREEN_KIND_RULES.timelineFilterPayloadKeyReserved, {
      message:
        `[Feature ${featureName}] Screen "${screenId}" (timeline) filter payloadKey ` +
        `"${filter.payloadKey}" is reserved for the visible window; use another key.`,
    });
  }
}

export function validateTimelineScreen(
  ctx: ScreenValidationContext,
  screenId: string,
  screen: TimelineScreenDefinition,
): void {
  const featureName = ctx.feature.name;
  if (screen.lanes.length === 0) {
    throw bootRuleError(SCREEN_KIND_RULES.timelineLanesEmpty, {
      message: `[Feature ${featureName}] Screen "${screenId}" (timeline) has an empty lanes list — declare at least one lane.`,
    });
  }
  const laneIds = new Set<string>();
  for (const lane of screen.lanes) {
    if (lane.id.trim() === "" || laneIds.has(lane.id)) {
      throw bootRuleError(SCREEN_KIND_RULES.timelineLaneIdDuplicate, {
        message: `[Feature ${featureName}] Screen "${screenId}" (timeline) lane id "${lane.id}" is empty or used twice — lane ids must be unique.`,
      });
    }
    laneIds.add(lane.id);
    rejectMissingQuery(featureName, screenId, "timeline", lane.query);
  }
  if (screen.filter !== undefined) validateTimelineFilter(featureName, screenId, screen.filter);
  if (screen.actionsRecordQuery !== undefined && (screen.actions ?? []).length === 0) {
    throw bootRuleError(SCREEN_KIND_RULES.timelineActionsRecordQueryWithoutActions, {
      message: `[Feature ${featureName}] Screen "${screenId}" (timeline) sets actionsRecordQuery without actions — only actions read its answer. Declare actions or remove actionsRecordQuery.`,
    });
  }
  validateTimelinePanels(ctx, screenId, screen);
  validateHeaderRowActions({
    featureName,
    screenId,
    screenKind: "timeline",
    detailFor: screen.detailFor,
    actions: screen.actions,
    allWriteHandlerQns: ctx.allWriteHandlerQns,
    lookups: ctx,
  });
}

function validateTimelinePanels(
  ctx: ScreenValidationContext,
  screenId: string,
  screen: TimelineScreenDefinition,
): void {
  const featureName = ctx.feature.name;
  const panelIds = new Set<string>();
  const addPanelId = (id: string, context: string): void => {
    if (panelIds.has(id)) {
      throw bootRuleError(SCREEN_KIND_RULES.timelinePanelIdDuplicate, {
        message: `[Feature ${featureName}] Screen "${screenId}" (timeline) has duplicate panel id "${id}" (${context}). Give each panel a unique id.`,
      });
    }
    panelIds.add(id);
  };
  for (const panel of screen.panels ?? []) {
    addPanelId(panel.id, panel.kind);
    validateDashboardStatGroupPanel(
      featureName,
      screenId,
      panel,
      addPanelId,
      ctx.featureMap,
      "timeline",
    );
  }
}

import type { TimelineScreenDefinition } from "../types/screen.ts";
import { bootRuleError } from "./boot-rule.ts";
import { validateHeaderRowActions } from "./screens-dashboard-actions.ts";
import { validateDashboardStatGroupPanel } from "./screens-dashboard-stat-group.ts";
import { SCREEN_KIND_RULES } from "./screens-kind-rules.ts";
import { rejectMissingQuery, type ScreenValidationContext } from "./screens-kind-shared.ts";
import type { ScreenSite } from "./screens-nav-targets.ts";

const WINDOW_PAYLOAD_KEYS: readonly string[] = ["from", "to"];

function validateTimelineFilter(
  site: ScreenSite<"timeline">,
  filter: NonNullable<TimelineScreenDefinition["filter"]>,
): void {
  if (filter.payloadKey.trim() === "" || filter.options.length === 0) {
    throw bootRuleError(SCREEN_KIND_RULES.timelineFilterOptionsEmpty, {
      message: `${site.where} filter needs a non-empty ` + `payloadKey and at least one option.`,
    });
  }
  const seenValues = new Set<string>();
  for (const option of filter.options) {
    if (option.value === "" || seenValues.has(option.value)) {
      throw bootRuleError(SCREEN_KIND_RULES.timelineFilterOptionValueInvalid, {
        message:
          `${site.where} filter option "${option.label}" has ` +
          `${option.value === "" ? "an empty" : `the duplicate`} value "${option.value}" — "" is the built-in "All" chip and values must be unique. Give each option a distinct, non-empty value.`,
      });
    }
    seenValues.add(option.value);
  }
  if (WINDOW_PAYLOAD_KEYS.includes(filter.payloadKey)) {
    throw bootRuleError(SCREEN_KIND_RULES.timelineFilterPayloadKeyReserved, {
      message:
        `${site.where} filter payloadKey ` +
        `"${filter.payloadKey}" is reserved for the visible window; use another key.`,
    });
  }
}

export function validateTimelineScreen(
  ctx: ScreenValidationContext,
  site: ScreenSite<"timeline">,
  screen: TimelineScreenDefinition,
): void {
  if (screen.lanes.length === 0) {
    throw bootRuleError(SCREEN_KIND_RULES.timelineLanesEmpty, {
      message: `${site.where} has an empty lanes list — declare at least one lane.`,
    });
  }
  const laneIds = new Set<string>();
  for (const lane of screen.lanes) {
    if (lane.id.trim() === "" || laneIds.has(lane.id)) {
      throw bootRuleError(SCREEN_KIND_RULES.timelineLaneIdDuplicate, {
        message: `${site.where} lane id "${lane.id}" is empty or used twice — lane ids must be unique.`,
      });
    }
    laneIds.add(lane.id);
    rejectMissingQuery(site, lane.query);
  }
  if (screen.filter !== undefined) validateTimelineFilter(site, screen.filter);
  if (screen.actionsRecordQuery !== undefined && (screen.actions ?? []).length === 0) {
    throw bootRuleError(SCREEN_KIND_RULES.timelineActionsRecordQueryWithoutActions, {
      message: `${site.where} sets actionsRecordQuery without actions — only actions read its answer. Declare actions or remove actionsRecordQuery.`,
    });
  }
  validateTimelinePanels(ctx, site, screen);
  validateHeaderRowActions(ctx, site, screen);
}

function validateTimelinePanels(
  ctx: ScreenValidationContext,
  site: ScreenSite<"timeline">,
  screen: TimelineScreenDefinition,
): void {
  const panelIds = new Set<string>();
  const addPanelId = (id: string, context: string): void => {
    if (panelIds.has(id)) {
      throw bootRuleError(SCREEN_KIND_RULES.timelinePanelIdDuplicate, {
        message: `${site.where} has duplicate panel id "${id}" (${context}). Give each panel a unique id.`,
      });
    }
    panelIds.add(id);
  };
  for (const panel of screen.panels ?? []) {
    addPanelId(panel.id, panel.kind);
    validateDashboardStatGroupPanel(ctx, site, panel, addPanelId);
  }
}

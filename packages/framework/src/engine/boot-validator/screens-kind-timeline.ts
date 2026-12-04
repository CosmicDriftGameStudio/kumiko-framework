import type { TimelineScreenDefinition } from "../types/screen.ts";
import { bootRuleError } from "./boot-rule.ts";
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
}

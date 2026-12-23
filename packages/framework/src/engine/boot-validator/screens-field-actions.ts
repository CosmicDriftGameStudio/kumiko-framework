import { normalizeEditField } from "../screen-helpers.ts";
import type { EditFieldSpec } from "../types/screen.ts";
import { bootRuleError } from "./boot-rule.ts";
import { FORM_LAYOUT_RULES } from "./screens-forms-layout-rules.ts";
import type { ScreenSite } from "./screens-nav-targets.ts";

export function rejectFieldActions(
  site: ScreenSite,
  context: string,
  fieldSpec: EditFieldSpec,
): void {
  const { featureName, screenId } = site;
  const normalized = normalizeEditField(fieldSpec);
  if (normalized.actions === undefined) return;
  throw bootRuleError(FORM_LAYOUT_RULES.fieldActionsUnsupported, {
    message:
      `[Feature ${featureName}] Screen "${screenId}" (${context}) field "${normalized.field}" sets actions, ` +
      `but field actions exist only on projectionDetail fields sections. Remove actions or move the field.`,
  });
}

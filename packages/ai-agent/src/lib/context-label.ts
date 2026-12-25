// @runtime client
import type { AgentContext } from "../types.ts";
import type { Translate } from "./translate.ts";
import { translateOrFallback } from "./translate.ts";

// Never shows `recordId` — it's a UUID. A screen-provided `label` (focus) wins,
// then the screen title, which is richer than `entityName` since
// useAgentContext() only sets `entityName` alongside a `screenId` or a focus.
export function contextLabel(context: AgentContext, t: Translate): string {
  if (context.label) return context.label;
  if (context.screenId) {
    return translateOrFallback(t, `screen:${context.screenId}.title`, context.screenId);
  }
  if (context.entityName) {
    return t("ai-agent:ui.contextEntity", { entity: context.entityName });
  }
  return t("ai-agent:ui.contextNone");
}

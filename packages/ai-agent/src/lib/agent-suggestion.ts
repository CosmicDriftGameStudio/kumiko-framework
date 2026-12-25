// @runtime client
import type { Translate } from "./translate.ts";

export type AgentSuggestion = { readonly label: string; readonly prompt: string };

export function genericSuggestion(t: Translate): AgentSuggestion {
  const label = t("ai-agent:ui.suggestionGeneric");
  return { label, prompt: label };
}

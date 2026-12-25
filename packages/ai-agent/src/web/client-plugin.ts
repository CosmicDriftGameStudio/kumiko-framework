import type { ClientFeatureDefinition } from "@cosmicdrift/kumiko-renderer/web";
import { AI_AGENT_FEATURE_NAME } from "../constants.ts";
import { AI_AGENT_I18N } from "../i18n/index.ts";
import { toLocaleTranslations } from "../lib/locale-translations.ts";
import { AgentProvider } from "./agent-provider.tsx";
import { askClientActions } from "./ask-request.ts";
import { templateImportClientActions } from "./template-import-request.ts";

export function aiAgentClient(): ClientFeatureDefinition {
  return {
    name: AI_AGENT_FEATURE_NAME,
    translations: toLocaleTranslations(AI_AGENT_I18N),
    providers: [AgentProvider],
    clientActions: { ...templateImportClientActions, ...askClientActions },
  };
}

import { translationsByLocaleFromKeys } from "@cosmicdrift/kumiko-renderer";
import type { ClientFeatureDefinition } from "@cosmicdrift/kumiko-renderer/web";
import { HANDBOOK_GUIDES_SCREEN_ID, HANDBOOK_KNOWLEDGE_FEATURE } from "../constants.ts";
import { GUIDES_I18N } from "./guides-i18n.ts";
import { HandbookGuidesScreen } from "./guides-screen.tsx";
import { HELP_PANEL_I18N } from "./help-panel-i18n.ts";

// Apps mount it in createKumikoApp({ clientFeatures: [handbookKnowledgeClient()] }) for the guides screen.
export function handbookKnowledgeClient(): ClientFeatureDefinition {
  return {
    name: HANDBOOK_KNOWLEDGE_FEATURE,
    translations: translationsByLocaleFromKeys({ ...GUIDES_I18N, ...HELP_PANEL_I18N }),
    components: { [HANDBOOK_GUIDES_SCREEN_ID]: HandbookGuidesScreen },
  };
}

// The client half of the mount. The app shell adds AgentTrigger + AgentLayer;
// this list contributes auth, locale, and the agent provider.

import { templateRecordPreviewClient } from "@cosmicdrift/kumiko-ai-agent/template-preview/web";
import { aiAgentClient } from "@cosmicdrift/kumiko-ai-agent/web";
import { emailPasswordClient } from "@cosmicdrift/kumiko-bundled-features/auth-email-password/web";
import { textBlocksClient } from "@cosmicdrift/kumiko-bundled-features/template-resolver/web";
import { documentDesignerClient } from "@cosmicdrift/kumiko-document-designer/web";
import { localeDeClient } from "@cosmicdrift/kumiko-locale-de/web";
import { promptStoreClient } from "@cosmicdrift/kumiko-prompt-store/web";
import type { ClientFeatureDefinition } from "@cosmicdrift/kumiko-renderer/web";

export function serviceDeskClientFeatures(): readonly ClientFeatureDefinition[] {
  return [
    localeDeClient(),
    emailPasswordClient(),
    textBlocksClient(),
    documentDesignerClient(),
    aiAgentClient(),
    templateRecordPreviewClient(),
    promptStoreClient(),
  ];
}

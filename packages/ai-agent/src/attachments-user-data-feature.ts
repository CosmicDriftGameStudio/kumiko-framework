// Provides the EXT_USER_DATA export/delete hooks for the ai-agent-attachment
// entity as a standalone feature — mount it alongside
// createAiAgentAttachmentsFeature() + user-data-rights when a tenant needs
// attachment metadata in its GDPR export/forget pipeline. Kept separate
// (from both ai-agent-attachments AND ai-agent-user-data) so a consumer
// without the user-data-rights stack, or without attachments enabled at
// all, doesn't pull either as a hard dependency. Mirrors ai-agent-user-data.

import { defineFeature, EXT_USER_DATA } from "@cosmicdrift/kumiko-framework/engine";
import { AI_AGENT_ATTACHMENTS_FEATURE_NAME } from "./attachments.ts";
import {
  aiAgentAttachmentDeleteHook,
  aiAgentAttachmentExportHook,
} from "./hooks/ai-agent-attachment.userdata-hook.ts";

export const aiAgentAttachmentsUserDataFeature = defineFeature(
  "ai-agent-attachments-user-data",
  (r) => {
    r.describe(
      "GDPR (Art. 20 export / Art. 17 erasure) coverage for ai-agent-attachments' `ai-agent-attachment` entity. Mounts the EXT_USER_DATA export + delete hooks so a user's attachment metadata (fileName, mimeType, size — not the binary, which is the framework files feature's own GDPR surface) is included in the data export; `delete` hard-purges the user's own attachment rows, `anonymize` severs the author link but keeps the row (matching ai-agent-user-data's turn handling). Requires `ai-agent-attachments`, `user-data-rights`.",
    );
    r.requires({ features: [AI_AGENT_ATTACHMENTS_FEATURE_NAME, "user-data-rights"] });
    r.applyExtension({
      name: EXT_USER_DATA,
      entity: "ai-agent-attachment",
      export: aiAgentAttachmentExportHook,
      delete: aiAgentAttachmentDeleteHook,
    });
  },
);

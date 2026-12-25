// Provides the EXT_USER_DATA export/delete hooks for the ai-agent-turn and
// ai-agent-permission entities as a standalone feature — mount it alongside
// createAiAgentFeature() + user-data-rights when a tenant needs agent-chat
// history and permission rules in its GDPR export/forget pipeline. Kept
// separate so consumers without the user-data-rights stack don't pull a
// hard dependency.

import { defineFeature, EXT_USER_DATA } from "@cosmicdrift/kumiko-framework/engine";
import {
  aiAgentConversationDeleteHook,
  aiAgentConversationExportHook,
} from "./hooks/ai-agent-conversation.userdata-hook.ts";
import {
  aiAgentPermissionDeleteHook,
  aiAgentPermissionExportHook,
} from "./hooks/ai-agent-permission.userdata-hook.ts";
import {
  aiAgentTurnDeleteHook,
  aiAgentTurnExportHook,
} from "./hooks/ai-agent-turn.userdata-hook.ts";

export const aiAgentUserDataFeature = defineFeature("ai-agent-user-data", (r) => {
  r.describe(
    "GDPR (Art. 20 export / Art. 17 erasure) coverage for ai-agent's `ai-agent-turn`, `ai-agent-conversation` and `ai-agent-permission` entities. The conversation header (list title, derived from the first prompt) is exported per owner; `delete` hard-purges it, `anonymize` nulls `ownerId`, which makes the encrypted title unreadable. Mounts the EXT_USER_DATA export + delete hooks so a user's agent prompts, clarify answers, and tool results are included in the data export; `delete` hard-purges the user's own turns, `anonymize` severs the author link but keeps the row (a blockDelete retention hold requires the data to physically survive). Also exports the user's own `ai-agent-permission` rules (scope \"user\") and deletes them under both strategies — a permission rule is a stored preference with no retention interest, and `ownerUserId` sits in the unique index so it can't be severed the way the turn's author link is; tenant-scoped rules are untouched. Kept separate from `ai-agent` so consumers without the user-data-rights pipeline don't pull a hard dependency — requires `ai-agent`, `user-data-rights`.",
  );
  r.requires({ features: ["ai-agent", "user-data-rights"] });
  r.applyExtension({
    name: EXT_USER_DATA,
    entity: "ai-agent-turn",
    export: aiAgentTurnExportHook,
    delete: aiAgentTurnDeleteHook,
  });
  r.applyExtension({
    name: EXT_USER_DATA,
    entity: "ai-agent-conversation",
    export: aiAgentConversationExportHook,
    delete: aiAgentConversationDeleteHook,
  });
  r.applyExtension({
    name: EXT_USER_DATA,
    entity: "ai-agent-permission",
    export: aiAgentPermissionExportHook,
    delete: aiAgentPermissionDeleteHook,
  });
});

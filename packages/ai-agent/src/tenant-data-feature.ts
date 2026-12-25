// Kept apart from ai-agent (like ai-foundation-tenant-data) so an install without the
// tenant-lifecycle pipeline does not pull a hard dependency.

import { createForgetTenantRowsHook } from "@cosmicdrift/kumiko-ai-foundation";
import { defineFeature, EXT_TENANT_DATA } from "@cosmicdrift/kumiko-framework/engine";
import { aiAgentAttachmentEntity } from "./attachment-store.ts";
import { AI_AGENT_ATTACHMENTS_FEATURE_NAME, ATTACHMENT_ENTITY_NAME } from "./attachments.ts";
import { AI_AGENT_FEATURE_NAME } from "./constants.ts";
import { CONVERSATION_ENTITY_NAME } from "./conversation-ownership.ts";
import {
  aiAgentConversationEntity,
  aiAgentToolCallEntity,
  aiAgentTurnEntity,
  TOOL_CALL_ENTITY_NAME,
  TURN_ENTITY_NAME,
} from "./entity.ts";
import { AI_AGENT_PERMISSION_ENTITY_NAME, aiAgentPermissionEntity } from "./permission-entity.ts";

export const AI_AGENT_TENANT_DATA_FEATURE_NAME = "ai-agent-tenant-data";
export const AI_AGENT_ATTACHMENTS_TENANT_DATA_FEATURE_NAME = "ai-agent-attachments-tenant-data";

export const aiAgentTenantDataFeature = defineFeature(AI_AGENT_TENANT_DATA_FEATURE_NAME, (r) => {
  r.describe(
    "GDPR tenant-destroy coverage for ai-agent: forgets a destroyed tenant's turns, tool calls, permission rules and conversations. Requires `ai-agent` and `tenant-lifecycle`.",
  );
  r.uiHints({
    displayLabel: "AI agent · Tenant-Destroy",
    category: "compliance",
    recommended: false,
  });
  r.requires({ features: [AI_AGENT_FEATURE_NAME, "tenant-lifecycle"] });
  r.applyExtension({
    name: EXT_TENANT_DATA,
    entity: TURN_ENTITY_NAME,
    destroy: createForgetTenantRowsHook(TURN_ENTITY_NAME, aiAgentTurnEntity),
  });
  r.applyExtension({
    name: EXT_TENANT_DATA,
    entity: TOOL_CALL_ENTITY_NAME,
    destroy: createForgetTenantRowsHook(TOOL_CALL_ENTITY_NAME, aiAgentToolCallEntity),
  });
  r.applyExtension({
    name: EXT_TENANT_DATA,
    entity: AI_AGENT_PERMISSION_ENTITY_NAME,
    destroy: createForgetTenantRowsHook(AI_AGENT_PERMISSION_ENTITY_NAME, aiAgentPermissionEntity),
  });
  r.applyExtension({
    name: EXT_TENANT_DATA,
    entity: CONVERSATION_ENTITY_NAME,
    destroy: createForgetTenantRowsHook(CONVERSATION_ENTITY_NAME, aiAgentConversationEntity),
  });
});

export const aiAgentAttachmentsTenantDataFeature = defineFeature(
  AI_AGENT_ATTACHMENTS_TENANT_DATA_FEATURE_NAME,
  (r) => {
    r.describe(
      "GDPR tenant-destroy coverage for ai-agent-attachments: forgets a destroyed tenant's attachment rows. The uploaded file itself (file_refs/storage) is covered by files-tenant-data. Requires `ai-agent-attachments` and `tenant-lifecycle`.",
    );
    r.uiHints({
      displayLabel: "AI agent attachments · Tenant-Destroy",
      category: "compliance",
      recommended: false,
    });
    r.requires({ features: [AI_AGENT_ATTACHMENTS_FEATURE_NAME, "tenant-lifecycle"] });
    r.applyExtension({
      name: EXT_TENANT_DATA,
      entity: ATTACHMENT_ENTITY_NAME,
      destroy: createForgetTenantRowsHook(ATTACHMENT_ENTITY_NAME, aiAgentAttachmentEntity),
    });
  },
);

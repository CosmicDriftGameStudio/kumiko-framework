// EXT_USER_DATA hooks for the ai-agent-conversation header (GDPR Art. 20
// export / Art. 17 erasure). Per-user via `ownerId`, the subject of the title.

import { createEventStoreExecutor, selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  type UserDataDeleteHook,
  type UserDataExportHook,
} from "@cosmicdrift/kumiko-framework/engine";
import { reraiseAsKumikoError } from "@cosmicdrift/kumiko-framework/errors";
import {
  aiAgentConversationTableFromRegistry,
  CONVERSATION_ENTITY_NAME,
} from "../conversation-ownership.ts";
import { aiAgentConversationEntity } from "../entity.ts";

export const aiAgentConversationExportHook: UserDataExportHook = async (ctx) => {
  const table = aiAgentConversationTableFromRegistry(ctx.registry);
  const rows = await selectMany<Record<string, unknown>>(ctx.db, table, {
    tenantId: ctx.tenantId,
    ownerId: ctx.userId,
  });
  if (rows.length === 0) return null;
  return { entity: CONVERSATION_ENTITY_NAME, rows };
};

// "anonymize" severs the owner link and keeps the row, like the turn hook: the
// title is encrypted under that subject, so nulling it makes it unreadable.
export const aiAgentConversationDeleteHook: UserDataDeleteHook = async (ctx, strategy) => {
  const table = aiAgentConversationTableFromRegistry(ctx.registry);
  const executor = createEventStoreExecutor(table, aiAgentConversationEntity, {
    entityName: CONVERSATION_ENTITY_NAME,
  });
  const systemUser = createSystemUser(ctx.tenantId);
  const rows = await selectMany<{ id: string }>(ctx.db, table, {
    tenantId: ctx.tenantId,
    ownerId: ctx.userId,
  });

  for (const row of rows) {
    const result =
      strategy === "anonymize"
        ? await executor.update({ id: row.id, changes: { ownerId: null } }, systemUser, ctx.db, {
            skipOptimisticLock: true,
          })
        : await executor.forget({ id: row.id }, systemUser, ctx.db);
    if (!result.isSuccess) throw reraiseAsKumikoError(result.error);
  }
};

// EXT_USER_DATA hooks for the ai-agent-permission entity (GDPR Art. 20
// export / Art. 17 erasure). Lives apart from ai-agent so consumers without
// the user-data-rights pipeline don't pull a hard dependency.

import { createEventStoreExecutor, selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  type UserDataDeleteHook,
  type UserDataExportHook,
} from "@cosmicdrift/kumiko-framework/engine";
import { reraiseAsKumikoError } from "@cosmicdrift/kumiko-framework/errors";
import {
  AI_AGENT_PERMISSION_ENTITY_NAME,
  aiAgentPermissionEntity,
  aiAgentPermissionTableFromRegistry,
} from "../permission-entity.ts";

export const aiAgentPermissionExportHook: UserDataExportHook = async (ctx) => {
  const table = aiAgentPermissionTableFromRegistry(ctx.registry);
  const rows = await selectMany<Record<string, unknown>>(ctx.db, table, {
    tenantId: ctx.tenantId,
    scope: "user",
    ownerUserId: ctx.userId,
  });
  if (rows.length === 0) return null;
  return { entity: AI_AGENT_PERMISSION_ENTITY_NAME, rows };
};

// Both strategies delete: severing is impossible here — ownerUserId is
// required with a "" default and sits in the unique index, so a field set
// to "" collides with the tenant rule for the same handlerQn. Deleting is
// still defensible, unlike the turn hook ("a blockDelete retention hold
// requires the data to physically survive"): a permission rule is a stored
// preference, not user content — there's no retention interest in it.
export const aiAgentPermissionDeleteHook: UserDataDeleteHook = async (ctx) => {
  const table = aiAgentPermissionTableFromRegistry(ctx.registry);
  const executor = createEventStoreExecutor(table, aiAgentPermissionEntity, {
    entityName: AI_AGENT_PERMISSION_ENTITY_NAME,
  });
  const systemUser = createSystemUser(ctx.tenantId);
  const rows = await selectMany<{ id: string }>(ctx.db, table, {
    tenantId: ctx.tenantId,
    scope: "user",
    ownerUserId: ctx.userId,
  });

  for (const row of rows) {
    const result = await executor.forget({ id: row.id }, systemUser, ctx.db);
    if (!result.isSuccess) throw reraiseAsKumikoError(result.error);
  }
};

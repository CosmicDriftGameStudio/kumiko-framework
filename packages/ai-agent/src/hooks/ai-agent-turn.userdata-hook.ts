// EXT_USER_DATA hooks for the ai-agent-turn entity (GDPR Art. 20 export /
// Art. 17 erasure). Lives apart from ai-agent so consumers without the
// user-data-rights pipeline don't pull a hard dependency.
//
// Per-user: every turn carries `authorId` — the session-user whose
// stream:turn/approve/reject call produced it, captured at write time (see
// feature.ts's appendTurn — always the session user's id, never payload).
//
// Uses aiAgentTurnTableFromRegistry (not a second module-level buildEntityTable)
// to match the read-side of ai-agent/feature.ts.

import { createEventStoreExecutor, selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  type UserDataDeleteHook,
  type UserDataExportHook,
} from "@cosmicdrift/kumiko-framework/engine";
import { reraiseAsKumikoError } from "@cosmicdrift/kumiko-framework/errors";
import { aiAgentTurnEntity } from "../entity.ts";
import { aiAgentTurnTableFromRegistry } from "../feature.ts";

const ENTITY_NAME = "ai-agent-turn";

export const aiAgentTurnExportHook: UserDataExportHook = async (ctx) => {
  const table = aiAgentTurnTableFromRegistry(ctx.registry);
  const rows = await selectMany<Record<string, unknown>>(ctx.db, table, {
    tenantId: ctx.tenantId,
    authorId: ctx.userId,
  });
  if (rows.length === 0) return null;
  return { entity: ENTITY_NAME, rows };
};

// "delete": hard-purge the user's own turns via the executor.
// "anonymize": a retention hold (blockDelete) requires the ROW to survive —
// sever the author link only.
export const aiAgentTurnDeleteHook: UserDataDeleteHook = async (ctx, strategy) => {
  const table = aiAgentTurnTableFromRegistry(ctx.registry);
  const executor = createEventStoreExecutor(table, aiAgentTurnEntity, { entityName: ENTITY_NAME });
  const systemUser = createSystemUser(ctx.tenantId);
  const rows = await selectMany<{ id: string }>(ctx.db, table, {
    tenantId: ctx.tenantId,
    authorId: ctx.userId,
  });

  if (strategy === "anonymize") {
    for (const row of rows) {
      const result = await executor.update(
        { id: row.id, changes: { authorId: null } },
        systemUser,
        ctx.db,
        { skipOptimisticLock: true },
      );
      if (!result.isSuccess) throw reraiseAsKumikoError(result.error);
    }
    // skip: anonymize strategy is fully handled above (authorId severed on
    // every row) — must not also fall into the hard-delete/forget loop below.
    return;
  }

  for (const row of rows) {
    const result = await executor.forget({ id: row.id }, systemUser, ctx.db);
    if (!result.isSuccess) throw reraiseAsKumikoError(result.error);
  }
};

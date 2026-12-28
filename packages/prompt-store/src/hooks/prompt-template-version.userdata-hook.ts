// EXT_USER_DATA hooks for the prompt-template-version entity (GDPR Art. 20
// export / Art. 17 erasure). Lives apart from prompt-store so consumers
// without the user-data-rights pipeline don't pull a hard dependency.
//
// Per-user via `authorId` — the TenantAdmin who wrote/reverted this
// revision, captured at append-time. Rows written before `authorId`
// existed are unattributable and simply excluded (no backfill — see
// entity.ts).
//
// Uses promptVersionTableFromRegistry (not a second module-level
// buildEntityTable) to match the read-side of prompt-store/feature.ts —
// same rationale documented there.

import { createEventStoreExecutor, selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  type UserDataDeleteHook,
  type UserDataExportHook,
} from "@cosmicdrift/kumiko-framework/engine";
import { reraiseAsKumikoError } from "@cosmicdrift/kumiko-framework/errors";
import { PROMPT_TEMPLATE_VERSION_ENTITY } from "../constants.ts";
import { promptTemplateVersionEntity } from "../entity.ts";
import { promptVersionTableFromRegistry } from "../feature.ts";

export const promptTemplateVersionExportHook: UserDataExportHook = async (ctx) => {
  const table = promptVersionTableFromRegistry(ctx.registry);
  const rows = await selectMany<Record<string, unknown>>(ctx.db, table, {
    tenantId: ctx.tenantId,
    authorId: ctx.userId,
  });
  if (rows.length === 0) return null;
  return { entity: PROMPT_TEMPLATE_VERSION_ENTITY, rows };
};

// Every strategy only severs the person link: a revision may be the tenant's active prompt, so
// erasing its author must never remove content + note.
export const promptTemplateVersionDeleteHook: UserDataDeleteHook = async (ctx) => {
  const table = promptVersionTableFromRegistry(ctx.registry);
  const executor = createEventStoreExecutor(table, promptTemplateVersionEntity, {
    entityName: PROMPT_TEMPLATE_VERSION_ENTITY,
  });
  const systemUser = createSystemUser(ctx.tenantId);
  const rows = await selectMany<{ id: string }>(ctx.db, table, {
    tenantId: ctx.tenantId,
    authorId: ctx.userId,
  });

  for (const row of rows) {
    const result = await executor.update(
      { id: row.id, changes: { authorId: null } },
      systemUser,
      ctx.db,
      { skipOptimisticLock: true },
    );
    if (!result.isSuccess) throw reraiseAsKumikoError(result.error);
  }
};

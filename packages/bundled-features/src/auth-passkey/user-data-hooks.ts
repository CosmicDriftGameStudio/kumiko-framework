// EXT_USER_DATA hooks for user-passkey (GDPR Art. 15/17/20). Delete is executor-based so the
// forget replays through the event stream instead of a raw DELETE a rebuild would resurrect.

import { createEventStoreExecutor } from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  SYSTEM_TENANT_ID,
  type UserDataDeleteHook,
  type UserDataExportHook,
} from "@cosmicdrift/kumiko-framework/engine";
import { collectErasureFailure, decryptStoredPii, throwIfErasureFailed } from "../shared/index.ts";
import { userPasskeyEntity, userPasskeyTable } from "./schema/user-passkey.ts";

const executor = createEventStoreExecutor(userPasskeyTable, userPasskeyEntity, {
  entityName: "user-passkey",
});

// Never includes the credential id or public key: verification material, not portable personal data.
export const userPasskeyExportHook: UserDataExportHook = async (ctx) => {
  const rows = await ctx.db.global(userPasskeyTable).selectMany<{
    id: string;
    name: string;
    insertedAt: unknown;
    lastUsedAt: unknown;
  }>({ userId: ctx.userId });
  if (rows.length === 0) return null;
  return {
    entity: "user-passkey",
    rows: await Promise.all(
      rows.map(async (row) => ({
        name: await decryptStoredPii(row.name, "name", "passkey:export"),
        createdAt: String(row.insertedAt ?? ""),
        lastUsedAt: String(row.lastUsedAt ?? ""),
      })),
    ),
  };
};

export const userPasskeyDeleteHook: UserDataDeleteHook = async (ctx) => {
  const rows = await ctx.db
    .global(userPasskeyTable)
    .selectMany<{ id: string }>({ userId: ctx.userId });
  // skip: no passkey registered for this user
  if (rows.length === 0) return;
  const systemUser = createSystemUser(SYSTEM_TENANT_ID);
  const failures: string[] = [];
  for (const row of rows) {
    collectErasureFailure(
      await executor.forget({ id: row.id }, systemUser, ctx.db),
      "user-passkey",
      row.id,
      failures,
    );
  }
  throwIfErasureFailed(failures);
};

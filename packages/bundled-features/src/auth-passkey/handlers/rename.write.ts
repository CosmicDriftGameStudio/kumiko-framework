import { createEventStoreExecutor } from "@cosmicdrift/kumiko-framework/db";
import { defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import { PASSKEY_GLOBAL_ROWS_REASON } from "../credential-revoke-reason.ts";
import { findOwnPasskeyRow } from "../db/queries.ts";
import { passkeyNotFound } from "../errors.ts";
import { userPasskeyEntity, userPasskeyTable } from "../schema/user-passkey.ts";

const executor = createEventStoreExecutor(userPasskeyTable, userPasskeyEntity, {
  entityName: "user-passkey",
});

export function createRenameHandler() {
  return defineWriteHandler({
    name: "rename",
    systemScope: true,
    schema: z.object({ id: z.uuid(), name: z.string().trim().min(1).max(100) }),
    access: {
      openToAll: {
        reason:
          "each signed-in user renames only their own passkeys; the lookup filters " +
          "by the caller's own id",
        personalData: "tenant-members",
      },
    },
    description: "Renames one of the caller's own passkeys, for telling devices apart in the list.",
    agent: { expose: false },
    handler: async (event, ctx) => {
      const row = await findOwnPasskeyRow(
        ctx.systemDb.acknowledgeCrossTenant(PASSKEY_GLOBAL_ROWS_REASON),
        event.user.id,
        event.payload.id,
      );
      if (!row) return passkeyNotFound();
      const result = await executor.update(
        { id: row.id, version: row.version, changes: { name: event.payload.name } },
        event.user,
        ctx.systemDb.acknowledgeCrossTenant(PASSKEY_GLOBAL_ROWS_REASON),
      );
      if (!result.isSuccess) return result;
      return { isSuccess: true, data: { id: row.id } };
    },
  });
}

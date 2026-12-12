import { createEventStoreExecutor } from "@cosmicdrift/kumiko-framework/db";
import { defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import { revokeAllUserCredentials } from "../../auth-foundation/index.ts";
import {
  PASSKEY_CREDENTIAL_REVOKE_REASON,
  PASSKEY_GLOBAL_ROWS_REASON,
} from "../credential-revoke-reason.ts";
import { findOwnPasskeyRow } from "../db/queries.ts";
import { passkeyNotFound } from "../errors.ts";
import { userPasskeyEntity, userPasskeyTable } from "../schema/user-passkey.ts";

const executor = createEventStoreExecutor(userPasskeyTable, userPasskeyEntity, {
  entityName: "user-passkey",
});

export function createDeleteHandler() {
  return defineWriteHandler({
    name: "delete",
    systemScope: true,
    schema: z.object({ id: z.uuid() }),
    rateLimit: { per: "user+handler", limit: 20, windowSeconds: 300 },
    escapeHatch: { grants: ["unsafeRaw"], reason: PASSKEY_CREDENTIAL_REVOKE_REASON },
    access: {
      openToAll: {
        reason:
          "each signed-in user removes only their own passkeys; the lookup filters " +
          "by the caller's own id",
      },
    },
    description:
      "Removes one of the caller's own passkeys for good and signs their other sessions and access tokens out; use it when a device is lost or no longer trusted.",
    agent: { expose: false, risk: "high" },
    handler: async (event, ctx) => {
      const row = await findOwnPasskeyRow(
        ctx.systemDb.acknowledgeCrossTenant(PASSKEY_GLOBAL_ROWS_REASON),
        event.user.id,
        event.payload.id,
      );
      if (!row) return passkeyNotFound();
      const result = await executor.delete(
        { id: row.id },
        event.user,
        ctx.systemDb.acknowledgeCrossTenant(PASSKEY_GLOBAL_ROWS_REASON),
      );
      if (!result.isSuccess) return result;

      await revokeAllUserCredentials(
        ctx.registry,
        ctx.systemDb.unsafeRaw(PASSKEY_CREDENTIAL_REVOKE_REASON),
        event.user.id,
        {
          keepSessionId: event.user.sid,
          redis: ctx.services.redis,
          afterCommit: ctx.lifecycle.afterCommit,
        },
      );
      return { isSuccess: true, data: { deleted: true } };
    },
  });
}

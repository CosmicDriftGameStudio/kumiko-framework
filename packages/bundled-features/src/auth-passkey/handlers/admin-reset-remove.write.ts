import { access, defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import { revokeAllUserCredentials } from "../../auth-foundation/index.ts";
import { PASSKEY_CREDENTIAL_REVOKE_REASON } from "../credential-revoke-reason.ts";
import { removePasskeysOfUser } from "../system-passkeys.ts";

// Reached only through the adminResetCleanup extension. Credentials go first, so a failed revoke
// leaves the passkeys in place instead of a half-reset member.
export function createAdminResetRemoveHandler() {
  return defineWriteHandler({
    name: "admin-reset-remove",
    systemScope: true,
    schema: z.object({ userId: z.string().min(1) }),
    access: { roles: access.system },
    agent: { expose: false, risk: "high" },
    escapeHatch: { grants: ["unsafeRaw"], reason: PASSKEY_CREDENTIAL_REVOKE_REASON },
    handler: async (event, ctx) => {
      const runner = ctx.systemDb.unsafeRaw(PASSKEY_CREDENTIAL_REVOKE_REASON);
      const { userId } = event.payload;
      await revokeAllUserCredentials(ctx.registry, runner, userId, {
        redis: ctx.services.redis,
        afterCommit: ctx.lifecycle.afterCommit,
      });
      const removed = await removePasskeysOfUser(
        runner,
        userId,
        "a tenant admin's second-factor reset removes the member's global passkey rows",
        "admin reset",
      );
      return { isSuccess: true, data: { removed } };
    },
  });
}

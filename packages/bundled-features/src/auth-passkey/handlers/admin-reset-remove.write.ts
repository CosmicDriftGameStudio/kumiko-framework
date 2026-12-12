import { access, defineWriteHandler, SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import * as z from "zod";
import { revokeAllUserCredentials } from "../../auth-foundation/index.ts";
import { belongsOnlyToTenant } from "../admin-reset-scope.ts";
import {
  PASSKEY_CREDENTIAL_REVOKE_REASON,
  PASSKEY_GLOBAL_ROWS_REASON,
} from "../credential-revoke-reason.ts";
import { removePasskeysOfUser } from "../system-passkeys.ts";

// Reached only through the adminResetCleanup extension. Credentials go first, so a failed revoke
// leaves the passkeys in place instead of a half-reset member. A person who belongs to other tenants
// keeps their passkeys and sessions: nothing changes and nothing is signed out.
export function createAdminResetRemoveHandler() {
  return defineWriteHandler({
    name: "admin-reset-remove",
    systemScope: true,
    schema: z.object({ userId: z.string().min(1), actingTenantId: z.string().min(1) }),
    access: { roles: access.system },
    agent: { expose: false, risk: "high" },
    escapeHatch: { grants: ["unsafeRaw"], reason: PASSKEY_CREDENTIAL_REVOKE_REASON },
    handler: async (event, ctx) => {
      const { userId, actingTenantId } = event.payload;
      const onlyMember = await belongsOnlyToTenant(
        ctx.systemDb.acknowledgeCrossTenant(PASSKEY_GLOBAL_ROWS_REASON),
        userId,
        actingTenantId,
      );
      if (!onlyMember) return { isSuccess: true, data: { removed: 0 } };
      const runner = ctx.systemDb.unsafeRaw(PASSKEY_CREDENTIAL_REVOKE_REASON);
      await revokeAllUserCredentials(ctx.registry, runner, userId, {
        redis: ctx.services.redis,
        afterCommit: ctx.lifecycle.afterCommit,
      });
      const removed = await removePasskeysOfUser(
        createTenantDb({
          db: runner,
          tenantId: SYSTEM_TENANT_ID,
          mode: "system",
          reason: "a tenant admin's second-factor reset removes the member's global passkey rows",
        }),
        userId,
        "admin reset",
      );
      return { isSuccess: true, data: { removed } };
    },
  });
}

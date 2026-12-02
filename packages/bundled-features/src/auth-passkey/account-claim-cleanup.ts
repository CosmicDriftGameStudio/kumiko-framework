import { createEventStoreExecutor } from "@cosmicdrift/kumiko-framework/db";
import { createSystemUser, SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";
import { InternalError } from "@cosmicdrift/kumiko-framework/errors";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import type { AccountClaimCleanup } from "../auth-foundation/index.ts";
import { userPasskeyEntity, userPasskeyTable } from "./schema/user-passkey.ts";

const executor = createEventStoreExecutor(userPasskeyTable, userPasskeyEntity, {
  entityName: "user-passkey",
});

// Deletes the user's passkeys when a code login claims the account: they then belong to
// whoever registered the unconfirmed address.
export const passkeyAccountClaimCleanup: AccountClaimCleanup = {
  removeFactorsOfUser: async (runner, userId) => {
    const tenantDb = createTenantDb({
      db: runner,
      tenantId: SYSTEM_TENANT_ID,
      mode: "system",
      reason: "an e-mail ownership claim removes the user's global passkey rows",
    });
    const rows = await tenantDb.global(userPasskeyTable).selectMany<{ id: string }>({ userId });
    for (const row of rows) {
      const result = await executor.delete(
        { id: row.id },
        createSystemUser(SYSTEM_TENANT_ID),
        tenantDb,
      );
      if (!result.isSuccess) {
        throw new InternalError({
          message: `[auth-passkey] could not remove passkey ${row.id} on e-mail ownership claim: ${result.error.code}`,
        });
      }
    }
    return rows.length;
  },
};

import { createEventStoreExecutor, selectMany } from "@cosmicdrift/kumiko-framework/db";
import { createSystemUser, type TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { InternalError } from "@cosmicdrift/kumiko-framework/errors";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import type { AccountClaimCleanup } from "../auth-foundation/index.ts";
import { createTenantDbCache } from "../shared/index.ts";
import { userMfaEntity, userMfaTable } from "./schema/user-mfa.ts";
import { userMfaEmailEntity, userMfaEmailTable } from "./schema/user-mfa-email.ts";

const totpExecutor = createEventStoreExecutor(userMfaTable, userMfaEntity, {
  entityName: "user-mfa",
});
const emailExecutor = createEventStoreExecutor(userMfaEmailTable, userMfaEmailEntity, {
  entityName: "user-mfa-email",
});

// Deletes the user's second factors in every tenant when a code login claims the account:
// the factors then belong to whoever registered the unconfirmed address.
export const mfaAccountClaimCleanup: AccountClaimCleanup = {
  removeFactorsOfUser: async (runner, userId) => {
    const tenantDbFor = createTenantDbCache((tenantId) =>
      createTenantDb({
        db: runner,
        tenantId,
        mode: "system",
        reason: "an e-mail ownership claim removes the user's second factors in every tenant",
      }),
    );

    let removed = 0;
    for (const [table, executor] of [
      [userMfaTable, totpExecutor],
      [userMfaEmailTable, emailExecutor],
    ] as const) {
      const rows = await selectMany<{ id: string; tenantId: TenantId }>(runner, table, { userId });
      for (const row of rows) {
        const result = await executor.delete(
          { id: row.id },
          createSystemUser(row.tenantId),
          tenantDbFor(row.tenantId),
        );
        if (!result.isSuccess) {
          throw new InternalError({
            message: `[auth-mfa] could not remove factor row ${row.id} on e-mail ownership claim: ${result.error.code}`,
          });
        }
        removed++;
      }
    }
    return removed;
  },
};

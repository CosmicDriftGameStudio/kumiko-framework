import type { DbRunner } from "@cosmicdrift/kumiko-framework/db";
import { createEventStoreExecutor } from "@cosmicdrift/kumiko-framework/db";
import { createSystemUser, SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";
import { InternalError } from "@cosmicdrift/kumiko-framework/errors";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import { userPasskeyEntity, userPasskeyTable } from "./schema/user-passkey.ts";

const executor = createEventStoreExecutor(userPasskeyTable, userPasskeyEntity, {
  entityName: "user-passkey",
});

function systemPasskeyDb(runner: DbRunner, reason: string) {
  return createTenantDb({ db: runner, tenantId: SYSTEM_TENANT_ID, mode: "system", reason });
}

export async function removePasskeysOfUser(
  runner: DbRunner,
  userId: string,
  reason: string,
  failureContext: string,
): Promise<number> {
  const tenantDb = systemPasskeyDb(runner, reason);
  const rows = await tenantDb.global(userPasskeyTable).selectMany<{ id: string }>({ userId });
  for (const row of rows) {
    const result = await executor.delete(
      { id: row.id },
      createSystemUser(SYSTEM_TENANT_ID),
      tenantDb,
    );
    if (!result.isSuccess) {
      throw new InternalError({
        message: `[auth-passkey] could not remove passkey ${row.id} on ${failureContext}: ${result.error.code}`,
      });
    }
  }
  return rows.length;
}

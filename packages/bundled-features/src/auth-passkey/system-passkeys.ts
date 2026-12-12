import { createEventStoreExecutor, type TenantDb } from "@cosmicdrift/kumiko-framework/db";
import { createSystemUser, SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";
import { InternalError } from "@cosmicdrift/kumiko-framework/errors";
import { userPasskeyEntity, userPasskeyTable } from "./schema/user-passkey.ts";

const executor = createEventStoreExecutor(userPasskeyTable, userPasskeyEntity, {
  entityName: "user-passkey",
});

// The caller opens the system-tenant db, so the reason for it stands as a literal at the call site.
export async function removePasskeysOfUser(
  tenantDb: TenantDb,
  userId: string,
  failureContext: string,
): Promise<number> {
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

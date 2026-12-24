import type { EventStoreExecutor } from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  type UserDataDeleteHook,
  type UserDataHookCtx,
} from "@cosmicdrift/kumiko-framework/engine";
import { collectErasureFailure, throwIfErasureFailed } from "../../shared/index.ts";
import { featureMounted } from "./feature-mounted.ts";

type ReferencingTable = Parameters<UserDataHookCtx["db"]["selectMany"]>[0];

// For rows that outlive the user named in them: erasure removes only the id, via the executor so a
// rebuild replays it.
export function clearUserReferenceDeleteHook(source: {
  readonly featureName: string;
  readonly entityName: string;
  readonly table: ReferencingTable;
  readonly executor: Pick<EventStoreExecutor, "update">;
  readonly userField: string;
}): UserDataDeleteHook {
  const { featureName, entityName, table, executor, userField } = source;
  return async (ctx) => {
    // skip: source feature not mounted — its table doesn't exist, nothing to erase.
    if (!featureMounted(ctx, featureName)) return;
    const rows = await ctx.db.selectMany<{ readonly id: string; readonly version: number }>(
      table,
      { tenantId: ctx.tenantId, [userField]: ctx.userId },
      { fields: ["id", "version"] },
    );
    const systemUser = createSystemUser(ctx.tenantId);
    const failures: string[] = [];
    for (const row of rows) {
      collectErasureFailure(
        await executor.update(
          { id: row.id, version: row.version, changes: { [userField]: null } },
          systemUser,
          ctx.db,
        ),
        entityName,
        row.id,
        failures,
      );
    }
    throwIfErasureFailed(failures);
  };
}

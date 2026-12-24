import { buildEntityTable, createEventStoreExecutor } from "@cosmicdrift/kumiko-framework/db";
import {
  createEntity,
  createSystemUser,
  createTextField,
  type SessionUser,
  type TenantId,
  type UserDataDeleteHook,
} from "@cosmicdrift/kumiko-framework/engine";
import { collectErasureFailure, throwIfErasureFailed } from "../../shared/index.ts";

const technical = { required: true, personal: false, reason: "technical_reference" } as const;

/** Rows with their creator as the owner, and the hook every host feature has for them. */
export function ownedRows(
  name: string,
  access?: { readonly write: Readonly<Record<string, "all">> },
  as: (tenantId: TenantId) => SessionUser = createSystemUser,
) {
  const entity = createEntity({
    name,
    table: `read_forget_hooks_${name.replaceAll("-", "_")}`,
    fields: { text: createTextField(technical) },
    ...(access && { access }),
  });
  const table = buildEntityTable(entity);
  const executor = createEventStoreExecutor(table, entity, { entityName: name });
  const eachRowOf =
    (
      change: (
        id: string,
        ...rest: [...Parameters<UserDataDeleteHook>, SessionUser]
      ) => Promise<Parameters<typeof collectErasureFailure>[0]>,
    ): UserDataDeleteHook =>
    async (ctx, strategy) => {
      const { tenantId, userId: insertedById } = ctx;
      const failures: string[] = [];
      const rows = await ctx.db.selectMany<{ id: string }>(table, { tenantId, insertedById });
      for (const { id } of rows) {
        const outcome = await change(id, ctx, strategy, as(tenantId));
        collectErasureFailure(outcome, name, id, failures);
      }
      throwIfErasureFailed(failures);
    };
  const update = (changes: Record<string, unknown>) =>
    eachRowOf((id, { db }, _strategy, user) =>
      executor.update({ id, changes }, user, db, { skipOptimisticLock: true }),
    );
  const loseOwner = update({ insertedById: null });
  const forget = eachRowOf((id, { db }, _strategy, user) => executor.forget({ id }, user, db));
  return {
    name,
    entity,
    table,
    executor,
    redact: update({ text: "redacted" }),
    erase: ((ctx, strategy) =>
      strategy === "delete"
        ? forget(ctx, strategy)
        : loseOwner(ctx, strategy)) satisfies UserDataDeleteHook,
  };
}

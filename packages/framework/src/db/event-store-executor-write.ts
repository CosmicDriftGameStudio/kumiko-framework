import type { EventStoreExecutor } from "./event-store-executor.ts";
import type { ExecutorContext } from "./event-store-executor-context.ts";
import { createEventWriteSteps } from "./event-store-executor-write-append.ts";
import { createCreateSteps } from "./event-store-executor-write-create.ts";
import { createDeleteRestoreVerbs } from "./event-store-executor-write-delete-restore.ts";
import { createBatchWriteVerbs } from "./event-store-executor-write-many.ts";
import { createRowChecks } from "./event-store-executor-write-row-checks.ts";
import { createUpdateSteps } from "./event-store-executor-write-update.ts";
import { tenantDbWriteRunnerForTable } from "./tenant-db-runner.ts";

export function createWriteVerbs(
  ctx: ExecutorContext,
): Pick<
  EventStoreExecutor,
  "create" | "update" | "delete" | "forget" | "restore" | "createMany" | "updateMany"
> {
  const { table, entity, entityName } = ctx;
  const events = createEventWriteSteps(ctx);
  const checks = createRowChecks(ctx);
  const { prepareCreate, finishCreate } = createCreateSteps(ctx, events, checks);
  const { prepareUpdate, finishUpdate } = createUpdateSteps(ctx, events, checks);

  return {
    ...createBatchWriteVerbs({
      table,
      entity,
      entityName,
      prepareCreate,
      prepareUpdate,
      finishCreate,
      finishUpdate,
      appendConflictFailure: events.appendConflictFailure,
    }),
    ...createDeleteRestoreVerbs(ctx, events, checks),

    async create(payload, user, db, options) {
      const runner = tenantDbWriteRunnerForTable(db, "ctx.db executor create", table);
      const prepared = await prepareCreate(payload, user, db, options);
      if ("isSuccess" in prepared) return prepared;
      const applied = await events.appendAndApply(
        runner,
        prepared.toAppend,
        "projection insert returned no row",
      );
      if ("failure" in applied) return applied.failure;
      return {
        isSuccess: true,
        data: await finishCreate(db, runner, prepared, applied.event, applied.row),
      };
    },

    async update(payload, user, db, options) {
      const runner = tenantDbWriteRunnerForTable(db, "ctx.db executor update", table);
      const prepared = await prepareUpdate(payload, user, db, options);
      if ("isSuccess" in prepared) return prepared;
      try {
        const applied = await events.appendAndApply(
          runner,
          prepared.toAppend,
          "projection update returned no row",
        );
        if ("failure" in applied) return applied.failure;
        return {
          isSuccess: true,
          data: await finishUpdate(db, runner, prepared, applied.event, applied.row),
        };
      } catch (e) {
        // Two writers can both pass prepareUpdate's stale-version check; the unique index on
        // (aggregate_id, version) lets one win and the other lands here.
        return await events.appendConflictFailure(e, runner, {
          entityId: payload.id,
          expectedVersion: prepared.currentVersion,
          streamTenant: prepared.streamTenant,
        });
      }
    },
  };
}

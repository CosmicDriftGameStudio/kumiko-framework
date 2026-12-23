import type {
  EventStoreExecutor,
  ExecutorCreateOptions,
  ExecutorSaveContext,
  ExecutorUpdateOptions,
} from "@cosmicdrift/kumiko-types/event-store-executor-types";
import type { ExecutorManagedRunner } from "@cosmicdrift/kumiko-types/executor-brand";
import type { EntityDefinition } from "@cosmicdrift/kumiko-types/fields";
import type { EntityId } from "@cosmicdrift/kumiko-types/identifiers";
import type { TenantDb } from "@cosmicdrift/kumiko-types/tenant-db-types";
import type { SessionUser, TenantId } from "../engine/types/index.ts";
import { InternalError, type WriteFailure, writeFailure } from "../errors/index.ts";
import { appendMany } from "../event-store/append-many.ts";
import { VersionConflictError } from "../event-store/errors.ts";
import type { EventToAppend } from "../event-store/event-store.ts";
import type { StoredEvent } from "../event-store/index.ts";
import { findDuplicates } from "../utils/find-duplicates.ts";
import { applyCreatedEntityEvents, applyEntityEvent } from "./apply-entity-event.ts";
import type { DbRow } from "./connection.ts";
import type { TableColumns } from "./dialect.ts";
import { tryMapUniqueViolation } from "./event-store-executor-context.ts";
import { runInSavepointIfSupported } from "./query.ts";
import { withExecutorManagedWrites } from "./tenant-db.ts";
import { tenantDbWriteRunnerForTable } from "./tenant-db-runner.ts";

type WriteRunner = ReturnType<typeof tenantDbWriteRunnerForTable>;

export type PreparedCreate = {
  readonly aggregateId: string;
  readonly streamTenantId: TenantId | undefined;
  readonly streamTenant: TenantId;
  readonly data: DbRow;
  readonly flatCreateData: DbRow;
  readonly claimedFileRefIds: readonly string[];
  readonly toAppend: EventToAppend;
};

export type PreparedUpdate = {
  readonly id: EntityId;
  readonly previous: DbRow;
  readonly changes: DbRow;
  readonly changedPrevious: DbRow;
  readonly flatChangesPlain: DbRow;
  readonly streamTenant: TenantId;
  readonly currentVersion: number;
  readonly claimedFileRefIds: readonly string[];
  readonly toAppend: EventToAppend;
};

type ConflictContext = {
  readonly entityId: EntityId;
  readonly expectedVersion: number;
  readonly streamTenant: TenantId;
};

type BatchDeps = {
  readonly table: TableColumns;
  readonly entity: EntityDefinition;
  readonly entityName: string;
  readonly prepareCreate: (
    payload: Record<string, unknown>,
    user: SessionUser,
    db: TenantDb,
    options: ExecutorCreateOptions | undefined,
  ) => Promise<WriteFailure | PreparedCreate>;
  readonly prepareUpdate: (
    payload: { id: EntityId; version?: number | undefined; changes: Record<string, unknown> },
    user: SessionUser,
    db: TenantDb,
    options: ExecutorUpdateOptions | undefined,
  ) => Promise<WriteFailure | PreparedUpdate>;
  readonly finishCreate: (
    db: TenantDb,
    runner: WriteRunner,
    prepared: PreparedCreate,
    event: StoredEvent,
    row: DbRow,
  ) => Promise<ExecutorSaveContext>;
  readonly finishUpdate: (
    db: TenantDb,
    runner: WriteRunner,
    prepared: PreparedUpdate,
    event: StoredEvent,
    row: DbRow,
  ) => Promise<ExecutorSaveContext>;
  readonly appendConflictFailure: (
    error: unknown,
    runner: WriteRunner,
    conflict: ConflictContext,
  ) => Promise<WriteFailure>;
};

// Prepares one by one and stops at the first failure, before anything is written.
async function prepareAll<TInput, TPrepared extends PreparedCreate | PreparedUpdate>(
  inputs: readonly TInput[],
  prepare: (input: TInput) => Promise<WriteFailure | TPrepared>,
): Promise<WriteFailure | TPrepared[]> {
  const prepared: TPrepared[] = [];
  for (const input of inputs) {
    const result = await prepare(input);
    if ("isSuccess" in result) return result;
    prepared.push(result);
  }
  return prepared;
}

type AppliedBatch = { readonly events: readonly StoredEvent[]; readonly rows: readonly DbRow[] };

// One savepoint: the shared append statement plus the projection rows that `apply` writes.
function appendAndApply(
  runner: WriteRunner,
  prepared: readonly { readonly toAppend: EventToAppend }[],
  apply: (events: readonly StoredEvent[], sp: ExecutorManagedRunner) => Promise<readonly DbRow[]>,
): Promise<AppliedBatch> {
  return runInSavepointIfSupported(withExecutorManagedWrites(runner), async (sp) => {
    const events = await appendMany(
      sp,
      prepared.map((item) => item.toAppend),
    );
    return { events, rows: await apply(events, sp) };
  });
}

async function finishAll<TPrepared>(
  prepared: readonly TPrepared[],
  { events, rows }: AppliedBatch,
  finish: (item: TPrepared, event: StoredEvent, row: DbRow) => Promise<ExecutorSaveContext>,
): Promise<{ readonly isSuccess: true; readonly data: ExecutorSaveContext[] }> {
  const saved: ExecutorSaveContext[] = [];
  for (const [index, item] of prepared.entries()) {
    const event = events[index];
    const row = rows[index];
    if (event === undefined || row === undefined) {
      throw new InternalError({ message: `batch write: no event or row at position ${index}` });
    }
    saved.push(await finish(item, event, row));
  }
  return { isSuccess: true, data: saved };
}

export function createBatchWriteVerbs(
  deps: BatchDeps,
): Pick<EventStoreExecutor, "createMany" | "updateMany"> {
  const { table, entity, entityName } = deps;

  // Attributes a failed batch to the stream that lost; the whole batch is rolled back either way.
  async function batchFailure(
    error: unknown,
    runner: WriteRunner,
    conflicts: readonly ConflictContext[],
  ): Promise<WriteFailure> {
    const mapped = tryMapUniqueViolation(error, entityName);
    if (mapped) return mapped;
    const failedAggregateId = error instanceof VersionConflictError ? error.aggregateId : undefined;
    const conflict =
      conflicts.find((candidate) => String(candidate.entityId) === failedAggregateId) ??
      conflicts[0];
    if (conflict === undefined) throw error;
    return deps.appendConflictFailure(error, runner, conflict);
  }

  // One UPDATE per row because every row sets different columns.
  async function applyUpdatedEvents(events: readonly StoredEvent[], sp: ExecutorManagedRunner) {
    const applied: DbRow[] = [];
    for (const event of events) {
      const result = await applyEntityEvent(event, table, entity, sp);
      if (result.kind !== "applied" || result.row === null) {
        throw new InternalError({
          message: `${entityName}.updateMany: projection update returned no row`,
        });
      }
      applied.push(result.row);
    }
    return applied;
  }

  return {
    async createMany(payloads, user, db, options) {
      if (payloads.length === 0) return { isSuccess: true, data: [] };
      const runner = tenantDbWriteRunnerForTable(db, "ctx.db executor createMany", table);
      const prepared = await prepareAll(payloads, (payload) =>
        deps.prepareCreate(payload, user, db, options),
      );
      if (!Array.isArray(prepared)) return prepared;

      let committed: AppliedBatch;
      try {
        committed = await appendAndApply(runner, prepared, (events, sp) =>
          applyCreatedEntityEvents(events, table, entity, sp),
        );
      } catch (e) {
        return await batchFailure(
          e,
          runner,
          prepared.map((item) => ({
            entityId: item.aggregateId,
            expectedVersion: 0,
            streamTenant: item.streamTenant,
          })),
        );
      }

      return finishAll(prepared, committed, (item, event, row) =>
        deps.finishCreate(db, runner, item, event, row),
      );
    },

    async updateMany(items, user, db, options) {
      if (items.length === 0) return { isSuccess: true, data: [] };
      const [duplicateId] = findDuplicates(items.map((item) => String(item.id)));
      if (duplicateId !== undefined) {
        return writeFailure(
          new InternalError({ message: `${entityName}.updateMany: duplicate id ${duplicateId}` }),
        );
      }
      const runner = tenantDbWriteRunnerForTable(db, "ctx.db executor updateMany", table);
      const prepared = await prepareAll(items, (item) =>
        deps.prepareUpdate(item, user, db, options),
      );
      if (!Array.isArray(prepared)) return prepared;

      let committed: AppliedBatch;
      try {
        committed = await appendAndApply(runner, prepared, applyUpdatedEvents);
      } catch (e) {
        return await batchFailure(
          e,
          runner,
          prepared.map((item) => ({
            entityId: item.id,
            expectedVersion: item.currentVersion,
            streamTenant: item.streamTenant,
          })),
        );
      }

      return finishAll(prepared, committed, (item, event, row) =>
        deps.finishUpdate(db, runner, item, event, row),
      );
    },
  };
}

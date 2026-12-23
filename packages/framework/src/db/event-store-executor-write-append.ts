import type { EntityId } from "@cosmicdrift/kumiko-types/identifiers";
import type { SessionUser, TenantId } from "../engine/types/index.ts";
import { IdempotentReplayError } from "../errors/classes.ts";
import {
  VersionConflictError as FrameworkVersionConflict,
  InternalError,
  type WriteFailure,
  writeFailure,
} from "../errors/index.ts";
import { IdempotentAppendConflictError as EventStoreIdempotentAppendConflict } from "../event-store/errors.ts";
import type { EventToAppend } from "../event-store/event-store.ts";
import {
  append,
  VersionConflictError as EventStoreVersionConflict,
  getStreamVersion,
} from "../event-store/index.ts";
import { applyEntityEvent } from "./apply-entity-event.ts";
import { rehydrateCompoundTypes } from "./compound-types.ts";
import type { DbRow } from "./connection.ts";
import {
  buildEventMetadata,
  type ExecutorContext,
  tryMapUniqueViolation,
} from "./event-store-executor-context.ts";
import { runInSavepointIfSupported } from "./query.ts";
import { withExecutorManagedWrites } from "./tenant-db.ts";
import type { tenantDbWriteRunnerForTable } from "./tenant-db-runner.ts";

export type WriteRunner = ReturnType<typeof tenantDbWriteRunnerForTable>;
export type AppendedEvent = Awaited<ReturnType<typeof append>>;

export function createEventWriteSteps(ctx: ExecutorContext) {
  const { table, entity, entityName, decryptForRead } = ctx;
  const eventVersion = entity.eventVersion ?? 1;

  function entityEvent(
    user: SessionUser,
    event: Pick<EventToAppend, "aggregateId" | "tenantId" | "expectedVersion" | "type" | "payload">,
  ): EventToAppend {
    return {
      ...event,
      aggregateType: entityName,
      eventVersion,
      metadata: buildEventMetadata(user),
    };
  }

  // Fallback for conflicts that carry no current version: the version read before the
  // append is stale after a lost race. -1 when the lookup itself fails.
  async function versionAfterConflict(
    runner: WriteRunner,
    aggregateId: string,
    tenantId: TenantId,
  ): Promise<number> {
    try {
      return await getStreamVersion(runner, aggregateId, tenantId);
    } catch {
      return -1;
    }
  }

  async function appendConflictFailure(
    error: unknown,
    runner: WriteRunner,
    conflict: {
      readonly entityId: EntityId;
      readonly expectedVersion: number;
      readonly streamTenant: TenantId;
    },
  ): Promise<WriteFailure> {
    if (error instanceof EventStoreVersionConflict) {
      return writeFailure(
        new FrameworkVersionConflict({
          entityId: conflict.entityId,
          expectedVersion: conflict.expectedVersion,
          currentVersion:
            error.currentVersion ??
            (await versionAfterConflict(runner, String(conflict.entityId), conflict.streamTenant)),
        }),
      );
    }
    if (error instanceof EventStoreIdempotentAppendConflict) {
      return writeFailure(new IdempotentReplayError({ idempotencyKey: error.idempotencyKey }));
    }
    throw error;
  }

  // Savepoint: Postgres aborts the WHOLE surrounding transaction once any statement in it errors,
  // even if the JS error is caught. A bare pool connection (seeds, tests) gets a plain call.
  function applyInSavepoint(runner: WriteRunner, event: AppendedEvent) {
    return runInSavepointIfSupported(withExecutorManagedWrites(runner), async (sp) =>
      applyEntityEvent(event, table, entity, sp),
    );
  }

  function projectedRowOrFailure(
    applied: Awaited<ReturnType<typeof applyEntityEvent>>,
    noRowMessage: string,
  ): { readonly row: DbRow } | { readonly failure: WriteFailure } {
    if (applied.kind !== "applied" || applied.row === null) {
      return { failure: writeFailure(new InternalError({ message: noRowMessage })) };
    }
    return { row: applied.row };
  }

  // Append and projection share one savepoint, so a losing writer's unique violation or a failed
  // projection write rolls both back. A create with a deterministic id can collide with an existing
  // stream: that is version_conflict, not internal_error.
  async function appendAndApply(
    runner: WriteRunner,
    toAppend: EventToAppend,
    noRowMessage: string,
  ): Promise<
    { readonly event: AppendedEvent; readonly row: DbRow } | { readonly failure: WriteFailure }
  > {
    let committed: { event: AppendedEvent; applied: Awaited<ReturnType<typeof applyEntityEvent>> };
    try {
      committed = await runInSavepointIfSupported(withExecutorManagedWrites(runner), async (sp) => {
        const event = await append(sp, toAppend);
        const applied = await applyEntityEvent(event, table, entity, sp);
        return { event, applied };
      });
    } catch (e) {
      const mapped = tryMapUniqueViolation(e, entityName);
      if (mapped) return { failure: mapped };
      return {
        failure: await appendConflictFailure(e, runner, {
          entityId: toAppend.aggregateId,
          expectedVersion: toAppend.expectedVersion,
          streamTenant: toAppend.tenantId,
        }),
      };
    }
    const projected = projectedRowOrFailure(committed.applied, noRowMessage);
    return "failure" in projected ? projected : { event: committed.event, row: projected.row };
  }

  // For an event that is already appended. Application-level unique violations become 409
  // unique_violation, every other error propagates.
  async function applyProjection(
    runner: WriteRunner,
    event: AppendedEvent,
    noRowMessage: string,
  ): Promise<{ readonly row: DbRow } | { readonly failure: WriteFailure }> {
    let applied: Awaited<ReturnType<typeof applyEntityEvent>>;
    try {
      applied = await applyInSavepoint(runner, event);
    } catch (e) {
      const mapped = tryMapUniqueViolation(e, entityName);
      if (mapped) return { failure: mapped };
      throw e;
    }
    return projectedRowOrFailure(applied, noRowMessage);
  }

  async function readProjectedRow(row: DbRow): Promise<DbRow> {
    return await decryptForRead(rehydrateCompoundTypes(row, entity) as DbRow);
  }

  return {
    entityEvent,
    appendConflictFailure,
    appendAndApply,
    applyInSavepoint,
    applyProjection,
    readProjectedRow,
  };
}

export type EventWriteSteps = ReturnType<typeof createEventWriteSteps>;

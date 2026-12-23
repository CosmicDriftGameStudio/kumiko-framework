import type { EntityId } from "@cosmicdrift/kumiko-types/identifiers";
import type { TenantDb } from "@cosmicdrift/kumiko-types/tenant-db-types";
import type { SessionUser, TenantId } from "../engine/types/index.ts";
import {
  InternalError,
  NotFoundError,
  UnprocessableError,
  type WriteFailure,
  writeFailure,
} from "../errors/index.ts";
import { isSubjectErasedConflict } from "../errors/subject-erased.ts";
import { ArchivedStreamError } from "../event-store/errors.ts";
import { append, getStreamVersion } from "../event-store/index.ts";
import {
  assertIrreversibleOperationAllowed,
  isIrreversibleEntityVerb,
} from "../pipeline/irreversible-operation-gate.ts";
import { rehydrateCompoundTypes } from "./compound-types.ts";
import type { DbRow } from "./connection.ts";
import { holdsCiphertextOrSecret } from "./entity-field-encryption.ts";
import type { EventStoreExecutor } from "./event-store-executor.ts";
import { type ExecutorContext, entityEventName } from "./event-store-executor-context.ts";
import type {
  AppendedEvent,
  EventWriteSteps,
  WriteRunner,
} from "./event-store-executor-write-append.ts";
import type { RowChecks } from "./event-store-executor-write-row-checks.ts";
import { projectEntityEvent } from "./event-store-executor-write-steps.ts";
import { isLockGuardBypassed } from "./lock-guard.ts";
import { runInSavepointIfSupported } from "./query.ts";
import { tenantDbWriteRunnerForTable } from "./tenant-db-runner.ts";

export function createDeleteRestoreVerbs(
  ctx: ExecutorContext,
  events: EventWriteSteps,
  checks: RowChecks,
): Pick<EventStoreExecutor, "delete" | "forget" | "restore"> {
  const {
    table,
    entity,
    entityName,
    softDelete,
    streamTenantFor,
    streamTenantOverrideFailure,
    encryptForStorage,
    decryptForRead,
    stripSensitive,
    assertStreamWritable,
    loadWriteSnapshot,
  } = ctx;

  // Delete and forget events keep only plaintext columns: their readers use size, isDeleted,
  // ids and FKs, restore reads the table row and the rebuild ignores the payload. A personal,
  // encrypted or sensitive value there would only be one more copy to encrypt, shred and scrub.
  function plaintextSnapshot(row: Record<string, unknown>): Record<string, unknown> {
    return Object.fromEntries(
      Object.entries(row).filter(([key]) => !holdsCiphertextOrSecret(entity, key)),
    );
  }

  // Appends a delete or forget event, removes the row through applyEntityEvent (live equals
  // rebuild) and runs the custom projections.
  async function commitRemoval(args: {
    readonly verb: "delete" | "forget";
    readonly db: TenantDb;
    readonly runner: WriteRunner;
    readonly user: SessionUser;
    readonly id: EntityId;
    readonly existing: Record<string, unknown>;
    readonly streamTenant: TenantId;
    readonly expectedVersion: number;
    readonly lockGuardBypassed: boolean;
  }): ReturnType<EventStoreExecutor["delete"]> {
    const { verb, runner, user, id, existing, expectedVersion, streamTenant } = args;
    const previous = plaintextSnapshot(existing);
    const toAppend = events.entityEvent(user, {
      aggregateId: String(id),
      tenantId: streamTenant,
      expectedVersion,
      type: entityEventName(entityName, verb === "delete" ? "deleted" : "forgotten"),
      payload: verb === "delete" ? { previous, hard: !softDelete } : { previous },
    });
    let event: AppendedEvent;
    try {
      event = await runInSavepointIfSupported(runner, async (sp) => append(sp, toAppend));
    } catch (e) {
      return events.appendConflictFailure(e, runner, {
        entityId: id,
        expectedVersion,
        streamTenant,
      });
    }
    const applied = await events.applyInSavepoint(runner, event);
    if (applied.kind !== "applied") {
      return writeFailure(
        new InternalError({ message: `projection ${verb}: applyEntityEvent skipped` }),
      );
    }
    const echoEvent = { ...event, payload: { previous } };
    await projectEntityEvent(args.db, runner, event, echoEvent);
    return {
      isSuccess: true,
      data: {
        kind: "delete",
        id,
        data: existing,
        entityName,
        event: echoEvent,
        ...(args.lockGuardBypassed && { lockGuardBypassed: true }),
      },
    };
  }

  // Tenant boundary: db.fetchOne applies TenantDb's tenant predicate, selectMany(runner, ...)
  // did not — any caller could un-delete a foreign tenant's row by id. "system"-mode dbs still
  // read unfiltered. No isDeleted filter: restore targets exactly the soft-deleted row.
  async function loadSoftDeletedRow(
    db: TenantDb,
    id: EntityId,
    streamTenantId: TenantId | undefined,
  ): Promise<{ readonly row: DbRow } | { readonly failure: WriteFailure }> {
    const row = await db.fetchOne(table, { id });
    if (!row) return { failure: writeFailure(new NotFoundError(entityName, id)) };
    const streamTenantMismatch = streamTenantOverrideFailure(db, row, streamTenantId);
    if (streamTenantMismatch) return { failure: streamTenantMismatch };
    if (!row["isDeleted"]) {
      return {
        failure: writeFailure(
          new UnprocessableError("not_deleted", { i18nKey: "errors.notDeleted" }),
        ),
      };
    }
    return { row: row as DbRow };
  }

  // A forgotten subject has no key any more: restore re-encrypts the stored row and reports
  // that as a failure result like any other write conflict instead of throwing.
  async function appendRestoredEvent(args: {
    readonly runner: WriteRunner;
    readonly user: SessionUser;
    readonly id: EntityId;
    readonly previousPlain: DbRow;
    readonly streamTenantId: TenantId | undefined;
    readonly currentVersion: number;
  }): Promise<{ readonly event: AppendedEvent } | { readonly failure: WriteFailure }> {
    const { runner, user, id, streamTenantId, currentVersion } = args;
    const streamTenant = streamTenantFor(user, streamTenantId);
    try {
      const previous = await encryptForStorage(stripSensitive(args.previousPlain), user, {
        keyTenantId: streamTenantId,
      });
      const event = await runInSavepointIfSupported(runner, (sp) =>
        append(
          sp,
          events.entityEvent(user, {
            aggregateId: String(id),
            tenantId: streamTenant,
            expectedVersion: currentVersion,
            type: entityEventName(entityName, "restored"),
            payload: { previous },
          }),
        ),
      );
      return { event };
    } catch (e) {
      if (isSubjectErasedConflict(e)) return { failure: writeFailure(e) };
      return {
        failure: await events.appendConflictFailure(e, runner, {
          entityId: id,
          expectedVersion: currentVersion,
          streamTenant,
        }),
      };
    }
  }

  async function commitRestore(args: {
    readonly db: TenantDb;
    readonly runner: WriteRunner;
    readonly user: SessionUser;
    readonly id: EntityId;
    readonly data: DbRow;
    readonly streamTenantId: TenantId | undefined;
  }): ReturnType<EventStoreExecutor["restore"]> {
    const { db, runner, user, id, streamTenantId } = args;
    const streamTenant = streamTenantFor(user, streamTenantId);
    await assertStreamWritable(db, id, streamTenant);
    const currentVersion = await getStreamVersion(runner, String(id), streamTenant);
    // Restore keeps the whole soft-deleted row as `previous`, unlike delete and forget:
    // document ingest re-ingests from its fileName and storageKey, and the search index
    // rebuilds the document from it, searchable personal fields included. Rows predating
    // the subject-KMS rollout may still hold plaintext pii, and envelope encryption is
    // not idempotent: decrypt, then re-encrypt.
    const previousPlain = await decryptForRead(rehydrateCompoundTypes(args.data, entity));
    const appended = await appendRestoredEvent({
      runner,
      user,
      id,
      previousPlain,
      streamTenantId,
      currentVersion,
    });
    if ("failure" in appended) return appended.failure;
    const { event } = appended;

    // Soft-delete unique indexes are partial (WHERE is_deleted = false), so a live row may
    // have re-taken the value this restore brings back.
    const projected = await events.applyProjection(
      runner,
      event,
      "projection restore returned no row",
    );
    if ("failure" in projected) return projected.failure;
    const restored = await events.readProjectedRow(projected.row);

    const echoEvent = { ...event, payload: { previous: stripSensitive(previousPlain) } };
    await projectEntityEvent(db, runner, event, echoEvent);
    return {
      isSuccess: true,
      data: {
        kind: "save",
        id: String(id),
        data: restored,
        changes: { isDeleted: false },
        previous: previousPlain,
        isNew: false,
        entityName,
        event: echoEvent,
      },
    };
  }

  return {
    async delete(payload, user, db, options) {
      if (isIrreversibleEntityVerb("delete", entity)) {
        assertIrreversibleOperationAllowed(`${entityName}.delete (entity has no softDelete)`);
      }
      const runner = tenantDbWriteRunnerForTable(db, "ctx.db executor delete", table);
      const streamTenantId = options?.streamTenantId;
      const streamTenant = streamTenantFor(user, streamTenantId);
      const snapshot = await loadWriteSnapshot(db, payload.id, user, {
        streamTenant,
        parentVisibility: options?.parentVisibility,
      });
      if (snapshot.row === null) return writeFailure(new NotFoundError(entityName, payload.id));
      const existing = snapshot.row;
      const streamTenantMismatch = streamTenantOverrideFailure(db, existing, streamTenantId);
      if (streamTenantMismatch) return streamTenantMismatch;

      const denied =
        (await checks.storedRowOwnershipFailure({
          action: "delete",
          id: payload.id,
          row: existing,
          user,
          db,
          options,
        })) ?? checks.recordLockedFailure(existing, payload.id, user, options);
      if (denied) return denied;

      if (snapshot.archived) throw new ArchivedStreamError(streamTenant, String(payload.id));

      if (options?.expect) {
        const expectFailure = checks.expectMismatchFailure(
          snapshot.rawRow,
          payload.id,
          options.expect,
        );
        if (expectFailure) return expectFailure;
      }
      return commitRemoval({
        verb: "delete",
        db,
        runner,
        user,
        id: payload.id,
        existing,
        streamTenant,
        // Stream version from the snapshot, not row.version: ctx.events.append can bump the
        // stream without touching the row.
        expectedVersion: snapshot.streamVersion,
        lockGuardBypassed: isLockGuardBypassed(user, options),
      });
    },

    // Hard-purge (Art. 17). Emits `forgotten`, which hard-deletes the row regardless of
    // softDelete and replays on rebuild. Loads without the isDeleted filter so trashed
    // (soft-deleted) rows are erased too.
    async forget(payload, user, db, options) {
      assertIrreversibleOperationAllowed(`${entityName}.forget`);
      const runner = tenantDbWriteRunnerForTable(db, "ctx.db executor forget", table);
      const raw = await db.fetchOne<Record<string, unknown>>(table, { id: payload.id });
      if (!raw) return writeFailure(new NotFoundError(entityName, payload.id));
      const unreadable = await checks.unreadableRowFailure(
        payload.id,
        user,
        db,
        options?.parentVisibility,
      );
      if (unreadable) return unreadable;
      const streamTenantId = options?.streamTenantId;
      const streamTenantMismatch = streamTenantOverrideFailure(db, raw, streamTenantId);
      if (streamTenantMismatch) return streamTenantMismatch;
      const existing = await events.readProjectedRow(raw);

      const denied = await checks.storedRowOwnershipFailure({
        action: "delete",
        id: payload.id,
        row: existing,
        user,
        db,
        options,
        systemUserBypasses: true,
      });
      if (denied) return denied;

      const streamTenant = streamTenantFor(user, streamTenantId);
      await assertStreamWritable(db, payload.id, streamTenant);
      const currentVersion = await getStreamVersion(runner, String(payload.id), streamTenant);

      // No personal value lands in the erasure event itself (see plaintextSnapshot); storage
      // tracking still needs size and isDeleted.
      return commitRemoval({
        verb: "forget",
        db,
        runner,
        user,
        id: payload.id,
        existing,
        streamTenant,
        expectedVersion: currentVersion,
        lockGuardBypassed: true,
      });
    },

    async restore(payload, user, db, options) {
      if (!softDelete) {
        return writeFailure(
          new UnprocessableError("soft_delete_not_enabled", {
            i18nKey: "errors.softDeleteNotEnabled",
          }),
        );
      }
      const runner = tenantDbWriteRunnerForTable(db, "ctx.db executor restore", table);
      const streamTenantId = options?.streamTenantId;
      // Before loadSoftDeletedRow: its not_deleted answer would confirm that an unreadable
      // live row exists.
      const unreadable = await checks.unreadableRowFailure(
        payload.id,
        user,
        db,
        options?.parentVisibility,
      );
      if (unreadable) return unreadable;
      const target = await loadSoftDeletedRow(db, payload.id, streamTenantId);
      if ("failure" in target) return target.failure;
      const data = target.row;

      const denied = await checks.storedRowOwnershipFailure({
        action: "restore",
        id: payload.id,
        row: data,
        user,
        db,
        options,
      });
      if (denied) return denied;

      return commitRestore({ db, runner, user, id: payload.id, data, streamTenantId });
    },
  };
}

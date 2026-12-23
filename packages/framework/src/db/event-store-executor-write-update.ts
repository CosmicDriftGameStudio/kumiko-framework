import type {
  ExecutorSaveContext,
  ExecutorUpdateOptions,
} from "@cosmicdrift/kumiko-types/event-store-executor-types";
import type { EntityId } from "@cosmicdrift/kumiko-types/identifiers";
import type { TenantDb } from "@cosmicdrift/kumiko-types/tenant-db-types";
import type { ZodType } from "zod";
import {
  type ErasedSubjectHandling,
  ErasedSubjectHandlings,
} from "../crypto/pii-field-encryption.ts";
import { buildUpdateSchema } from "../engine/schema-builder.ts";
import { isUnchangedValue } from "../engine/screen-helpers.ts";
import type { SessionUser, TenantId } from "../engine/types/index.ts";
import { NotFoundError, type WriteFailure, writeFailure } from "../errors/index.ts";
import { ArchivedStreamError } from "../event-store/errors.ts";
import { resolveFileHandles } from "../files/resolve-file-handles.ts";
import { flattenCompoundTypes } from "./compound-types.ts";
import type { DbRow } from "./connection.ts";
import { type LockGuardOption, WritePurposes } from "./event-store-executor.ts";
import {
  type ExecutorContext,
  entityEventName,
  type WriteSnapshot,
} from "./event-store-executor-context.ts";
import type {
  AppendedEvent,
  EventWriteSteps,
  WriteRunner,
} from "./event-store-executor-write-append.ts";
import { createWriteGuards } from "./event-store-executor-write-guards.ts";
import type { PreparedUpdate } from "./event-store-executor-write-many.ts";
import type { RowChecks } from "./event-store-executor-write-row-checks.ts";
import {
  fieldStateFailure,
  optimisticLockFailure,
  projectEntityEvent,
  runPreSave,
} from "./event-store-executor-write-steps.ts";
import { keepHiddenSubFields } from "./keep-hidden-embedded-sub-fields.ts";
import { isStatutorySystemWrite } from "./lock-guard.ts";
import { updateOwnershipFailure } from "./write-ownership-failures.ts";

type UpdatePayload = {
  id: EntityId;
  version?: number | undefined;
  changes: Record<string, unknown>;
};

type RowChange = {
  readonly previous: DbRow;
  readonly submittedChanges: DbRow;
  readonly verbChanges: Record<string, unknown>;
  readonly mergedNew: Record<string, unknown>;
};

// Erasure writes run after the subject key is gone; they store the erased
// sentinel for that subject's fields instead of failing on re-encrypt.
function erasureSentinelOption(
  options: LockGuardOption | undefined,
): { readonly onErasedSubject: ErasedSubjectHandling } | Record<string, never> {
  return options?.writePurpose === WritePurposes.erasure
    ? { onErasedSubject: ErasedSubjectHandlings.sentinel }
    : {};
}

type StoredRowSnapshot = Extract<WriteSnapshot, { readonly rawRow: unknown }>;
type UpdateTarget = {
  readonly snapshot: StoredRowSnapshot;
  readonly previous: DbRow;
  readonly streamTenant: TenantId;
};

export function createUpdateSteps(
  ctx: ExecutorContext,
  events: EventWriteSteps,
  checks: RowChecks,
) {
  const {
    entity,
    entityName,
    streamTenantFor,
    streamTenantOverrideFailure,
    encryptForStorage,
    ownerTransitionRekeys,
    stripSensitive,
    loadWriteSnapshot,
  } = ctx;
  const {
    assertTenantAllowedOnGlobalEntity,
    assertTenantKeyStaysInStreamTenant,
    assertOnlyEntityColumns,
    resolveVerbChanges,
    fieldApprovalFailure,
    assertChangesKeepId,
  } = createWriteGuards(ctx);
  let updateSchema: ZodType | undefined;
  const updateOutputSchema = () => (updateSchema ??= buildUpdateSchema(entity));

  async function loadUpdateTarget(
    payload: UpdatePayload,
    user: SessionUser,
    db: TenantDb,
    options: ExecutorUpdateOptions | undefined,
  ): Promise<UpdateTarget | { readonly failure: WriteFailure }> {
    assertTenantAllowedOnGlobalEntity(
      "update",
      "payload.changes.tenantId",
      payload.changes["tenantId"],
    );
    const streamTenantId = options?.streamTenantId;
    const streamTenant = streamTenantFor(user, streamTenantId);
    assertChangesKeepId(payload);
    const snapshot = await loadWriteSnapshot(db, payload.id, user, {
      includeDeleted: options?.includeDeleted === true,
      streamTenant,
      parentVisibility: options?.parentVisibility,
    });
    if (snapshot.row === null) {
      return { failure: writeFailure(new NotFoundError(entityName, payload.id)) };
    }
    const previous = snapshot.row;
    const streamTenantMismatch = streamTenantOverrideFailure(db, previous, streamTenantId);
    if (streamTenantMismatch) return { failure: streamTenantMismatch };
    assertTenantKeyStaysInStreamTenant(
      "update",
      "payload.changes.tenantId",
      payload.changes["tenantId"],
      [previous["tenantId"]],
      user,
      db,
    );
    return { snapshot, previous, streamTenant };
  }

  async function resolveUpdateChanges(
    payload: UpdatePayload,
    previous: DbRow,
    user: SessionUser,
    db: TenantDb,
    options: ExecutorUpdateOptions | undefined,
  ) {
    const submitted = assertOnlyEntityColumns("update", payload.changes);
    const handles = await resolveFileHandles(entity, entityName, submitted, db, user);
    if ("failure" in handles) return handles;
    const kept = keepHiddenSubFields(entity, handles.values, previous, user, options);
    if ("failure" in kept) return kept;
    const submittedChanges: DbRow = { ...kept.changes };
    const preSaveResult = await runPreSave(
      options?.preSave,
      submittedChanges,
      previous,
      false,
      entityName,
      "update",
      updateOutputSchema,
    );
    if ("failure" in preSaveResult) return preSaveResult;
    const resolved = resolveVerbChanges(options?.verb, preSaveResult.data, previous);
    if ("failure" in resolved) return resolved;
    checks.assertFieldWritesAllowed(db, "update", resolved.verbChanges);
    const approvalRequired = fieldApprovalFailure(user, resolved.verbChanges, previous);
    if (approvalRequired) return { failure: approvalRequired };
    return {
      submittedChanges,
      verbChanges: resolved.verbChanges,
      claimedFileRefIds: handles.claimedFileRefIds,
    };
  }

  async function updateDeniedFailure(
    id: EntityId,
    change: RowChange,
    user: SessionUser,
    db: TenantDb,
    options: ExecutorUpdateOptions | undefined,
  ): Promise<WriteFailure | undefined> {
    const { previous, mergedNew } = change;
    const streamTenantId = options?.streamTenantId;
    const writeAccess = await checks.resolveWriteAccess(
      user,
      streamTenantId,
      db,
      [previous, mergedNew],
      options?.parentVisibility,
    );
    const denied =
      updateOwnershipFailure({
        writeAccess,
        entity,
        entityName,
        user,
        streamTenantId,
        id,
        submittedChanges: change.submittedChanges,
        previous,
        changes: change.verbChanges,
        mergedNew,
      }) ?? checks.recordLockedFailure(previous, id, user, options);
    if (denied) return denied;
    // Statutory retention/erasure writes may change a condition field (e.g. null a PII
    // reference) and must not be blocked by the select rule — same exemption as the lock.
    if (isStatutorySystemWrite(user, options)) return undefined;
    return fieldStateFailure(entity.fields, mergedNew, previous);
  }

  function updateConcurrencyFailure(
    snapshot: StoredRowSnapshot,
    streamTenant: TenantId,
    { id, version }: UpdatePayload,
    options: ExecutorUpdateOptions | undefined,
  ): WriteFailure | undefined {
    if (snapshot.archived) throw new ArchivedStreamError(streamTenant, String(id));
    if (options?.expect) {
      const expectFailure = checks.expectMismatchFailure(snapshot.rawRow, id, options.expect);
      if (expectFailure) return expectFailure;
    }
    return optimisticLockFailure(id, version, snapshot.streamVersion, options?.skipOptimisticLock);
  }

  async function encryptUpdatePayload(
    { previous, verbChanges, mergedNew }: RowChange,
    user: SessionUser,
    options: ExecutorUpdateOptions | undefined,
  ) {
    const streamTenantId = options?.streamTenantId;
    // skipUnchanged is opt-in: an identical resubmitted key is dropped before encryption so
    // pii/encrypted fields get no fresh ciphertext. Direct callers (KEK rotation, backfill)
    // rely on the default to force re-encryption.
    const submittedChanges = options?.skipUnchanged
      ? Object.fromEntries(
          Object.entries(verbChanges).filter(
            ([key, value]) => !isUnchangedValue(value, previous[key]),
          ),
        )
      : verbChanges;
    // Crypto-shredding follows the current owner, so personal
    // fields not in this update are re-written under the new owner's key.
    // Owner -> absent is not re-keyed; the value stays under the old owner.
    const changesToPersist = {
      ...submittedChanges,
      ...ownerTransitionRekeys(previous, mergedNew, submittedChanges),
    };
    const flatChangesPlain = flattenCompoundTypes(changesToPersist, entity);
    // subjectSource: a partial change may carry a pii field without its ownerField.
    const flatChanges = await encryptForStorage(flatChangesPlain, user, {
      onlyKeys: Object.keys(changesToPersist),
      subjectSource: mergedNew,
      keyTenantId: streamTenantId,
      ...erasureSentinelOption(options),
    });

    // previous carries the old values of exactly the keys this event changes (owner-transition
    // rekeys included), so a projection can still undo a moved FK without the event growing by
    // the record size. It was decrypted on load, so it is re-encrypted with the pre-update row as
    // subject source; an ownerless-then-assigned row falls back to the owner this event sets.
    // Sensitive fields stay out: an old secret must not outlive an update inside the immutable event.
    const changedPrevious = stripSensitive(
      Object.fromEntries(
        Object.keys(changesToPersist)
          .filter((key) => key in previous)
          .map((key) => [key, previous[key]]),
      ),
    );
    const encryptedPrevious = await encryptForStorage(changedPrevious, user, {
      subjectSource: previous,
      keyTenantId: streamTenantId,
      ownerFallback: submittedChanges,
      ...erasureSentinelOption(options),
    });
    return { flatChangesPlain, flatChanges, encryptedPrevious, changedPrevious };
  }

  async function prepareUpdate(
    payload: UpdatePayload,
    user: SessionUser,
    db: TenantDb,
    options: ExecutorUpdateOptions | undefined,
  ): Promise<WriteFailure | PreparedUpdate> {
    const target = await loadUpdateTarget(payload, user, db, options);
    if ("failure" in target) return target.failure;
    const { snapshot, previous, streamTenant } = target;
    const resolved = await resolveUpdateChanges(payload, previous, user, db, options);
    if ("failure" in resolved) return resolved.failure;
    const { submittedChanges, verbChanges } = resolved;
    const mergedNew: Record<string, unknown> = { ...previous, ...verbChanges };
    const change = { previous, submittedChanges, verbChanges, mergedNew };
    const failure =
      (await updateDeniedFailure(payload.id, change, user, db, options)) ??
      updateConcurrencyFailure(snapshot, streamTenant, payload, options);
    if (failure) return failure;

    const currentVersion = snapshot.streamVersion;
    const encrypted = await encryptUpdatePayload(change, user, options);
    const verbName = options?.verb;
    return {
      id: payload.id,
      previous,
      changes: verbChanges,
      changedPrevious: encrypted.changedPrevious,
      flatChangesPlain: encrypted.flatChangesPlain,
      streamTenant,
      currentVersion,
      claimedFileRefIds: resolved.claimedFileRefIds,
      toAppend: events.entityEvent(user, {
        aggregateId: String(payload.id),
        tenantId: streamTenant,
        expectedVersion: currentVersion,
        type:
          verbName === undefined
            ? entityEventName(entityName, "updated")
            : `${entityName}.${verbName}`,
        payload: { changes: encrypted.flatChanges, previous: encrypted.encryptedPrevious },
      }),
    };
  }

  async function finishUpdate(
    db: TenantDb,
    runner: WriteRunner,
    prepared: PreparedUpdate,
    event: AppendedEvent,
    row: DbRow,
  ): Promise<ExecutorSaveContext> {
    const data = await events.readProjectedRow(row);
    const echoEvent = {
      ...event,
      payload: {
        changes: stripSensitive(prepared.flatChangesPlain),
        previous: stripSensitive(prepared.changedPrevious),
      },
    };
    await projectEntityEvent(db, runner, event, echoEvent);
    return {
      kind: "save",
      id: String(prepared.id),
      data,
      changes: prepared.changes,
      // The caller still gets the whole pre-update row; only the stored event is lean.
      previous: prepared.previous,
      isNew: false,
      entityName,
      event: echoEvent,
      claimedFileRefIds: prepared.claimedFileRefIds,
    };
  }

  return { prepareUpdate, finishUpdate };
}

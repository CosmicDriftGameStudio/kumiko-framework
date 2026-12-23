import type { ParentVisibilityOption } from "@cosmicdrift/kumiko-types/event-store-executor-types";
import type { EntityId } from "@cosmicdrift/kumiko-types/identifiers";
import type { TenantDb } from "@cosmicdrift/kumiko-types/tenant-db-types";
import { instructionFieldNames } from "../engine/instruction-fields.ts";
import { userCanWriteFieldRow } from "../engine/ownership.ts";
import { isRecordLocked } from "../engine/screen-helpers.ts";
import type { SessionUser, TenantId } from "../engine/types/index.ts";
import { PreconditionFailedError, RecordLockedError } from "../errors/classes.ts";
import { NotFoundError, type WriteFailure, writeFailure } from "../errors/index.ts";
import { assertInstructionFieldWriteAllowed } from "../pipeline/irreversible-operation-gate.ts";
import type { DbRow } from "./connection.ts";
import type { LockGuardOption } from "./event-store-executor.ts";
import { type ExecutorContext, ownershipSubject } from "./event-store-executor-context.ts";
import { ownershipDeniedFailure } from "./event-store-executor-write-steps.ts";
import { isFrameworkSystemUser, isLockGuardBypassed } from "./lock-guard.ts";
import { parentRulesFromOption, resolveParentWriteAccess } from "./parent-ownership.ts";
import { assertPersonalDataWrite, tableNameOf } from "./tenant-db.ts";

type StoredRowAccessOptions = {
  readonly streamTenantId?: TenantId | undefined;
  readonly parentVisibility?: ParentVisibilityOption | undefined;
};

export function createRowChecks(ctx: ExecutorContext) {
  const { table, entity, entityName, isRowReadable, assertExpectKeysComparable, expectColumnOf } =
    ctx;
  const entityInstructionFieldNames = instructionFieldNames(entity);

  // After preSave so derived fields count, before the event append so nothing persists.
  function assertFieldWritesAllowed(db: TenantDb, action: "create" | "update", data: DbRow): void {
    assertPersonalDataWrite(db, tableNameOf(table), Object.keys(data), entity);
    assertInstructionFieldWriteAllowed(
      entityName,
      action,
      Object.keys(data),
      entityInstructionFieldNames,
    );
  }

  function resolveWriteAccess(
    user: SessionUser,
    streamTenantId: TenantId | undefined,
    db: TenantDb,
    rows: readonly Record<string, unknown>[],
    parentVisibility: ParentVisibilityOption | undefined,
  ) {
    return resolveParentWriteAccess({
      accessMap: entity.access?.write,
      user: ownershipSubject(user, streamTenantId),
      rows,
      db,
      parents: parentRulesFromOption(parentVisibility, "write"),
    });
  }

  // Entity-level write ownership for delete, forget and restore: there is no "new" row, so the
  // stored row is checked against itself. Only forget lets the framework system user through.
  async function storedRowOwnershipFailure(args: {
    readonly action: "delete" | "restore";
    readonly id: EntityId;
    readonly row: DbRow;
    readonly user: SessionUser;
    readonly db: TenantDb;
    readonly options: StoredRowAccessOptions | undefined;
    readonly systemUserBypasses?: boolean;
  }): Promise<WriteFailure | undefined> {
    const { user, row, options } = args;
    const writeAccess = await resolveWriteAccess(
      user,
      options?.streamTenantId,
      args.db,
      [row],
      options?.parentVisibility,
    );
    if (args.systemUserBypasses && isFrameworkSystemUser(user)) return undefined;
    const subject = ownershipSubject(user, options?.streamTenantId);
    if (userCanWriteFieldRow(subject, writeAccess, row, row)) return undefined;
    return ownershipDeniedFailure({
      scope: "entity",
      entityName,
      action: args.action,
      userId: user.id,
      entityId: args.id,
    });
  }

  // A row the caller cannot read is reported as missing, like detail does, so a write
  // can neither change it nor echo its content back. Framework system writes skip the
  // check as they do for forget: their role never appears in a per-role read map.
  async function unreadableRowFailure(
    id: EntityId,
    user: SessionUser,
    db: TenantDb,
    parentVisibility: ParentVisibilityOption | undefined,
  ): Promise<WriteFailure | undefined> {
    if (isFrameworkSystemUser(user) || (await isRowReadable(id, user, db, parentVisibility))) {
      return undefined;
    }
    return writeFailure(new NotFoundError(entityName, id));
  }

  // update and delete funnel through here, so custom handlers and nested writes cannot
  // bypass the lock whatever they return. Setting the lock (unlocked row) passes.
  // Framework system writes that name a writePurpose (retention, erasure) are exempt:
  // statutory deletion must reach locked rows, and forget (Art. 17) never checks the lock
  // at all. The options are server-code only; no request field is ever copied into them.
  function recordLockedFailure(
    row: Readonly<Record<string, unknown>>,
    id: EntityId,
    user: SessionUser,
    options: LockGuardOption | undefined,
  ): WriteFailure | undefined {
    if (isLockGuardBypassed(user, options) || !isRecordLocked(entity.lockedWhen, row)) {
      return undefined;
    }
    return writeFailure(new RecordLockedError({ entityName, entityId: id }));
  }

  // Compares the `expect:` fields against the raw row of the write snapshot.
  function expectMismatchFailure(
    rawRow: Readonly<Record<string, unknown>>,
    id: EntityId,
    expect: Readonly<Record<string, unknown>>,
  ): WriteFailure | undefined {
    assertExpectKeysComparable(Object.keys(expect));
    const mismatch = Object.entries(expect).find(
      ([key, expected]) => rawRow[expectColumnOf(key)] !== expected,
    );
    return mismatch
      ? writeFailure(new PreconditionFailedError({ entityId: id, field: mismatch[0] }))
      : undefined;
  }

  return {
    assertFieldWritesAllowed,
    resolveWriteAccess,
    storedRowOwnershipFailure,
    unreadableRowFailure,
    recordLockedFailure,
    expectMismatchFailure,
  };
}

export type RowChecks = ReturnType<typeof createRowChecks>;

import type { TenantDb } from "../db/tenant-db.ts";
import type { HandlerContext } from "../engine/types/index.ts";
import type { DeletedFileRightsContext } from "./deleted-file-access.ts";
import { readFilesRouteOptions } from "./file-routes.ts";
import { createRecordReadCheck, type RecordReadCheck } from "./record-read-check.ts";
import { createRecordWriteCheck, type RecordWriteCheck } from "./record-write-check.ts";

export function deletedFileRightsContextOf(ctx: HandlerContext): DeletedFileRightsContext {
  const checkRecord = createRecordReadCheck(ctx.registry, (qn, payload) =>
    ctx.dispatch.query(qn, payload),
  );
  // One handler call has one caller, and every removed file of a record asks the same questions.
  const reads = new Map<string, Promise<boolean>>();
  const canReadRecord: RecordReadCheck = (target) =>
    memoized(reads, `${target.entityType}:${target.entityId}`, () => checkRecord(target));
  const checkWrite = createRecordWriteCheck({
    registry: ctx.registry,
    canReadRecord,
    tenantDbFor: () => ctx.db,
  });
  const writes = new Map<string, ReturnType<RecordWriteCheck>>();
  const canWriteRecord: RecordWriteCheck = (target) =>
    memoized(
      writes,
      `${target.entityType}:${target.entityId}:${target.fieldName}:${target.subField}`,
      () => checkWrite(target),
    );
  const entries = new Map<string, Promise<Record<string, unknown> | undefined>>();
  return {
    registry: ctx.registry,
    db: ctx.db,
    accessGuard: readFilesRouteOptions(ctx.registry).accessGuard,
    canReadRecord,
    canWriteRecord,
    loadEntry: (entityType, entityId, load) => memoized(entries, `${entityType}:${entityId}`, load),
  };
}

function memoized<T>(cache: Map<string, T>, key: string, compute: () => T): T {
  const answer = cache.get(key) ?? compute();
  cache.set(key, answer);
  return answer;
}

type DisplayNamesResolver = (
  db: TenantDb,
  userIds: readonly string[],
) => Promise<ReadonlyMap<string, string>>;

const isDisplayNamesResolver = (value: unknown): value is DisplayNamesResolver =>
  typeof value === "function";

/** Names from the `user` feature's exports; empty in an app without it. */
export async function userDisplayNamesOf(
  ctx: HandlerContext,
  userIds: readonly string[],
): Promise<ReadonlyMap<string, string>> {
  const exports = ctx.registry.features.get("user")?.exports;
  if (typeof exports !== "object" || exports === null) return new Map();
  if (!("resolveUserDisplayNames" in exports)) return new Map();
  const resolve = exports.resolveUserDisplayNames;
  return isDisplayNamesResolver(resolve) ? resolve(ctx.db, userIds) : new Map();
}

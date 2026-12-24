import type { TenantDb } from "../db/tenant-db.ts";
import type { HandlerContext } from "../engine/types/index.ts";
import type { DeletedFileRightsContext } from "./deleted-file-access.ts";
import { readFilesRouteOptions } from "./file-routes.ts";
import { createRecordReadCheck, type RecordReadCheck } from "./record-read-check.ts";
import { createRecordWriteCheck } from "./record-write-check.ts";

export function deletedFileRightsContextOf(ctx: HandlerContext): DeletedFileRightsContext {
  const checkRecord = createRecordReadCheck(ctx.registry, (qn, payload) =>
    ctx.dispatch.query(qn, payload),
  );
  // One handler call has one caller, and every removed file of a record asks the same detail query.
  const reads = new Map<string, Promise<boolean>>();
  const canReadRecord: RecordReadCheck = (target) => {
    const key = `${target.entityType}:${target.entityId}`;
    const answer = reads.get(key) ?? checkRecord(target);
    reads.set(key, answer);
    return answer;
  };
  return {
    registry: ctx.registry,
    db: ctx.db,
    accessGuard: readFilesRouteOptions(ctx.registry).accessGuard,
    canReadRecord,
    canWriteRecord: createRecordWriteCheck({
      registry: ctx.registry,
      canReadRecord,
      tenantDbFor: () => ctx.db,
    }),
  };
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

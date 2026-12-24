import type { TenantId } from "@cosmicdrift/kumiko-types/identifiers";
import { propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import { type AnyDb, selectMany, type WhereObject } from "../db/query.ts";
import type { BlockDeleteWindow } from "../engine/retention-hold.ts";
import type { Registry } from "../engine/types/index.ts";
import { collectSingleFileHolders } from "./purge-row-file-refs.ts";

type EntityTable = Parameters<typeof selectMany>[1];

/** The conditions under which a row is past its retention; a row matching any of them may go. */
export function releasedByRetention(
  referenceField: string,
  referenceCutoff: Temporal.Instant,
  deletedBefore: Temporal.Instant,
): readonly WhereObject[] {
  const deletedLongEnough = { isDeleted: true, deletedAt: { lt: deletedBefore } };
  if (referenceField === "deletedAt") return [deletedLongEnough];
  return [
    { [referenceField]: { lt: referenceCutoff } },
    // Nobody can fill in the reference of a deleted row, so an empty one would hold it forever.
    { ...deletedLongEnough, [referenceField]: null },
  ];
}

type RetentionFileHoldArgs = {
  readonly db: AnyDb;
  readonly registry: Registry;
  readonly tenantId: TenantId;
  /** Undefined when no feature resolves retention policies in this app. */
  readonly holds: ReadonlyMap<string, BlockDeleteWindow> | undefined;
};

type FileRefLink = {
  readonly id: string;
  readonly entityType: string | null;
  readonly entityId: string | null;
};

// Undefined: the entity holds nothing. Empty: it holds, and no end of the hold is known.
function releaseConditionsOf(
  { registry, holds }: RetentionFileHoldArgs,
  entityName: string,
): readonly WhereObject[] | undefined {
  if (holds === undefined) {
    return registry.getEntity(entityName)?.retention?.strategy === "blockDelete" ? [] : undefined;
  }
  const hold = holds.get(entityName);
  if (hold === undefined) return undefined;
  if (hold.referenceField === null) return [];
  return releasedByRetention(hold.referenceField, hold.cutoff, hold.cutoff);
}

async function hasHeldRow(
  { db, tenantId }: RetentionFileHoldArgs,
  table: EntityTable,
  match: WhereObject,
  releaseConditions: readonly WhereObject[],
): Promise<boolean> {
  const scoped =
    propertyOf(table, "tenantId") === undefined ? match : { ...match, tenantId: tenantId };
  const rows = await selectMany<{ id: unknown }>(db, table, scoped);
  if (rows.length === 0) return false;
  const releasedIds = new Set<unknown>();
  for (const condition of releaseConditions) {
    // A table without the column cannot prove the release, so the row stays held.
    if (Object.keys(condition).some((column) => propertyOf(table, column) === undefined)) continue;
    const released = await selectMany<{ id: unknown }>(db, table, { ...condition, ...scoped });
    for (const { id } of released) releasedIds.add(id);
  }
  return rows.some(({ id }) => !releasedIds.has(id));
}

/** True while a record the file belongs to, by binding or by a file field, must still be kept. */
export async function fileHeldByRetention(
  args: RetentionFileHoldArgs,
  fileRef: FileRefLink,
): Promise<boolean> {
  const { entityType, entityId } = fileRef;
  if (entityType !== null && entityId !== null) {
    const releaseConditions = releaseConditionsOf(args, entityType);
    if (releaseConditions !== undefined) {
      for (const proj of args.registry.getAllProjections().values()) {
        if (proj.isImplicit !== true || proj.source !== entityType || !proj.table) continue;
        if (await hasHeldRow(args, proj.table, { id: entityId }, releaseConditions)) return true;
      }
    }
  }
  for (const holder of collectSingleFileHolders(args.registry)) {
    const releaseConditions = releaseConditionsOf(args, holder.entityName);
    if (releaseConditions === undefined) continue;
    for (const field of holder.singleFields) {
      const match = { [field]: fileRef.id };
      if (await hasHeldRow(args, holder.table, match, releaseConditions)) return true;
    }
  }
  return false;
}

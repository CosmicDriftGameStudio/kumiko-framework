import type { TenantId } from "@cosmicdrift/kumiko-types/identifiers";
import { propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import { selectMany, type WhereObject } from "../db/query.ts";
import type { TenantDb } from "../db/tenant-db.ts";
import { tenantDbRunnerForTable } from "../db/tenant-db-runner.ts";
import type { BlockDeleteWindow } from "../engine/retention-hold.ts";
import { isSystemScopedSoftDeleteTable } from "../engine/soft-delete-cleanup.ts";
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
  readonly db: TenantDb;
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
  const entity = registry.getEntity(entityName);
  const hold = holds?.get(entityName);
  if (hold === undefined) {
    // A global entity's rows belong to no tenant, so one tenant's policies cannot release them.
    if (holds !== undefined && entity?.tenancy !== "global") return undefined;
    return entity?.retention?.strategy === "blockDelete" ? [] : undefined;
  }
  if (hold.referenceField === null) return [];
  return releasedByRetention(hold.referenceField, hold.cutoff, hold.cutoff);
}

async function hasHeldRow(
  { db, registry, tenantId }: RetentionFileHoldArgs,
  entityName: string,
  table: EntityTable,
  match: WhereObject,
  releaseConditions: readonly WhereObject[],
): Promise<boolean> {
  const entity = registry.getEntity(entityName);
  const isSystemScoped = entity !== undefined && isSystemScopedSoftDeleteTable(table, entity);
  const scoped = isSystemScoped ? match : { ...match, tenantId };
  const runner = tenantDbRunnerForTable(db, table);
  const rows = await selectMany<{ id: unknown }>(runner, table, scoped);
  if (rows.length === 0) return false;
  const releasedIds = new Set<unknown>();
  for (const condition of releaseConditions) {
    // A table without the column cannot prove the release, so the row stays held.
    if (Object.keys(condition).some((column) => propertyOf(table, column) === undefined)) continue;
    const released = await selectMany<{ id: unknown }>(runner, table, { ...condition, ...scoped });
    for (const { id } of released) releasedIds.add(id);
  }
  return rows.some(({ id }) => !releasedIds.has(id));
}

/** True while the record a file is bound to must be kept; the same answer for all its files. */
export async function boundRecordHeld(
  args: RetentionFileHoldArgs,
  entityType: string,
  entityId: string,
): Promise<boolean> {
  const releaseConditions = releaseConditionsOf(args, entityType);
  if (releaseConditions === undefined) return false;
  const tables = [...args.registry.getAllProjections().values()].flatMap((proj) =>
    proj.isImplicit === true && proj.source === entityType && proj.table ? [proj.table] : [],
  );
  // A held entity without a table to look into cannot prove its release.
  if (tables.length === 0) return true;
  for (const table of tables) {
    const match = { id: entityId };
    if (await hasHeldRow(args, entityType, table, match, releaseConditions)) return true;
  }
  return false;
}

/** True while a record naming the file in a single file field must be kept. */
export async function fileFieldHolderHeld(
  args: RetentionFileHoldArgs,
  fileRefId: string,
): Promise<boolean> {
  for (const holder of collectSingleFileHolders(args.registry)) {
    const { entityName, table, singleFields } = holder;
    const releaseConditions = releaseConditionsOf(args, entityName);
    if (releaseConditions === undefined) continue;
    for (const field of singleFields) {
      const match = { [field]: fileRefId };
      if (await hasHeldRow(args, entityName, table, match, releaseConditions)) return true;
    }
  }
  return false;
}

/** True while a record the file belongs to, by binding or by a file field, must still be kept. */
export async function fileHeldByRetention(
  args: RetentionFileHoldArgs,
  fileRef: FileRefLink,
): Promise<boolean> {
  const { id, entityType, entityId } = fileRef;
  const bound =
    entityType !== null && entityId !== null && (await boundRecordHeld(args, entityType, entityId));
  return bound || (await fileFieldHolderHeld(args, id));
}

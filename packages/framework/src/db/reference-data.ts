import type { ReferenceDataDef } from "@cosmicdrift/kumiko-types/config";
import type { EntityDefinition, FieldDefinition } from "@cosmicdrift/kumiko-types/fields";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { fetchOne } from "../db/query.ts";
import type { Registry } from "../engine/index.ts";
import { isUnchangedValue } from "../engine/screen-helpers.ts";
import { createSystemUser } from "../engine/system-user.ts";
import { SYSTEM_TENANT_ID } from "../engine/types/index.ts";
import { reraiseAsKumikoError } from "../errors/index.ts";
import { getStreamVersion } from "../event-store/event-store.ts";
import { flattenCompoundTypes, rehydrateCompoundTypes } from "./compound-types.ts";
import type { DbConnection } from "./connection.ts";
import { timestamptzInstantOf } from "./driver-value-preparation.ts";
import { entityTableFromRegistry } from "./entity-table-from-registry.ts";
import { createEventStoreExecutor } from "./event-store-executor.ts";
import { deleteRowsWithoutReplayableStream } from "./queries/event-store-orphan-rows.ts";
import { createTenantDb } from "./tenant-db.ts";

type ExistingRow = Record<string, unknown> & { id: string; version: number };

// The structural comparison cannot serialize bigint.
function toComparable(value: unknown): unknown {
  return typeof value === "bigint" ? Number(value) : value;
}

function isSameValue(
  field: FieldDefinition | undefined,
  stored: unknown,
  seeded: unknown,
): boolean {
  // One instant has many spellings, so timestamps compare as points in time.
  if (field?.type === "timestamp" && stored && seeded) {
    // The write path hands text that is no ISO instant to Postgres, so it cannot be compared here.
    const seededInstant = timestamptzInstantOf(seeded);
    return (
      seededInstant !== undefined && Temporal.Instant.from(String(stored)).equals(seededInstant)
    );
  }
  // A stored date is read back as a PlainDate, the seed spells it as text.
  if (field?.type === "date" && stored && seeded) return String(stored) === String(seeded);
  if (typeof seeded !== "object") return toComparable(stored) === toComparable(seeded);
  return isUnchangedValue(toComparable(stored), seeded);
}

// The row is in DB form and the seed in API form, so both go through the read shape first.
function changedSeedValues(
  entity: EntityDefinition,
  existing: Record<string, unknown>,
  row: Record<string, unknown>,
  upsertKey: string,
): Record<string, unknown> {
  const stored = rehydrateCompoundTypes(existing, entity);
  const seeded = rehydrateCompoundTypes(flattenCompoundTypes(row, entity), entity);
  return Object.fromEntries(
    Object.entries(row).filter(
      ([field]) =>
        field !== upsertKey && !isSameValue(entity.fields[field], stored[field], seeded[field]),
    ),
  );
}

/**
 * Seed reference data at boot time.
 * For each ReferenceDataDef: upsert rows (insert missing, update changed, never delete).
 * Upsert key defaults to the first field in the data object.
 *
 * Rows go through the entity's event-store executor as the system user in the
 * SYSTEM_TENANT_ID stream, so the seed is replayable on a projection rebuild.
 */
export async function seedReferenceData(
  defs: readonly ReferenceDataDef[],
  registry: Registry,
  db: DbConnection,
): Promise<{ inserted: number; updated: number }> {
  let inserted = 0;
  let updated = 0;
  const by = createSystemUser(SYSTEM_TENANT_ID);
  const systemDb = createTenantDb({
    db,
    tenantId: SYSTEM_TENANT_ID,
    mode: "system",
    reason: "reference data lives in the system tenant",
  });

  for (const def of defs) {
    const entity = registry.getEntity(def.entityName);
    if (!entity) continue;
    const firstKey = Object.keys(def.data[0] ?? {})[0];
    if (!firstKey) continue;
    const upsertKey = def.upsertKey ?? firstKey;

    const table = entityTableFromRegistry(registry, def.entityName, entity);
    const executor = createEventStoreExecutor(table, entity, { entityName: def.entityName });

    for (const row of def.data) {
      const keyValue = row[upsertKey];
      if (keyValue === undefined) continue;

      // Soft-deleted rows are invisible to executor.update, so treat them as missing and re-create.
      const existing = await fetchOne<ExistingRow>(db, table, {
        [upsertKey]: keyValue,
        tenantId: SYSTEM_TENANT_ID,
        ...(entity.softDelete && { isDeleted: false }),
      });

      // Rows seeded before reference data went through the executor have no events: update would
      // hit a stream-version conflict and a rebuild would drop them. Drop the row and re-create
      // it under the same id so its stream starts now.
      const hasNoStream =
        existing !== undefined && (await getStreamVersion(db, existing.id, SYSTEM_TENANT_ID)) === 0;

      if (existing && !hasNoStream) {
        const changes = changedSeedValues(entity, existing, row, upsertKey);
        if (Object.keys(changes).length === 0) continue;
        const result = await executor.update(
          { id: existing.id, version: existing.version, changes },
          by,
          systemDb,
        );
        if (!result.isSuccess) throw reraiseAsKumikoError(result.error);
        updated++;
        continue;
      }

      if (existing) {
        await deleteRowsWithoutReplayableStream(systemDb, { table, ids: [existing.id] });
      }
      const result = await executor.create(
        { ...row, ...(existing && { id: existing.id }), tenantId: SYSTEM_TENANT_ID },
        by,
        systemDb,
      );
      if (!result.isSuccess) throw reraiseAsKumikoError(result.error);
      inserted++;
    }
  }

  return { inserted, updated };
}

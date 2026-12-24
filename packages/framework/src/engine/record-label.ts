import type { TenantDb } from "../db/tenant-db.ts";
import { maskWriteOnlyFields } from "./field-access.ts";
import { normalizeAccessEntry, userCanReadFieldRow } from "./ownership.ts";
import { registeredEntityExecutor } from "./registered-entity-executor.ts";
import type { Registry, SessionUser } from "./types/index.ts";

/** The name of a record, its first searchable field, as far as the user may read it. */
export function recordLabelOf(
  registry: Registry,
  user: SessionUser,
  entityName: string,
  row: Readonly<Record<string, unknown>>,
): string | undefined {
  const entity = registry.getEntity(entityName);
  const labelField = registry.getSearchableFields(entityName)[0];
  const field = labelField === undefined ? undefined : entity?.fields[labelField];
  if (entity === undefined || labelField === undefined || field === undefined) return undefined;
  const readRule = normalizeAccessEntry(field.access?.read);
  if (readRule !== undefined && !userCanReadFieldRow(user, readRule, row)) return undefined;
  const label = maskWriteOnlyFields(entity, { [labelField]: row[labelField] })[labelField];
  return typeof label === "string" && label !== "" ? label : undefined;
}

/** `recordLabelOf` for a record not loaded yet; the caller checks that the user may read the entity. */
export async function loadRecordLabel(
  registry: Registry,
  db: TenantDb,
  user: SessionUser,
  entityName: string,
  entityId: string,
): Promise<string | undefined> {
  const executor = registeredEntityExecutor(registry, entityName);
  const row = await executor?.detail({ id: entityId }, user, db);
  return row ? recordLabelOf(registry, user, entityName, row) : undefined;
}

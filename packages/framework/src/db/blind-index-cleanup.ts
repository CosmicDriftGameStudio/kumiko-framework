// Immediate blind-index nulling after a subject erase.
//
// The deterministic bidx column would stay matchable after the subject is erased — a linkage window
// ("does any row hold value X"). This sweep closes it: the ciphertext names its subject inline
// (kumiko-pii:v1:<subjectKey>:...), so a LIKE-prefix match finds exactly the erased subject's
// rows — one UPDATE per lookupable field.
//
// It runs twice: in the forget transaction (eraseSubjectData), and again after the key erase
// (subject-key-eraser), because every write on a row with a userOwned field recomputes its index
// while the key still lives. The sweep is idempotent. Rows the forget run deletes/anonymizes via
// the executor get their bidx recomputed there; this sweep covers the rows left behind (foreign
// entities with userOwned fields).

import { parseTenantId, type TenantId } from "@cosmicdrift/kumiko-types/identifiers";
import { collectLookupableFields } from "../crypto/blind-index.ts";
import { subjectCiphertextLikePattern } from "../crypto/ciphertext-pattern.ts";
import { isSelfPiiField } from "../crypto/is-self-pii-field.ts";
import type { SubjectId } from "../crypto/kms-adapter.ts";
import { findEntity } from "../engine/find-entity.ts";
import type { FeatureDefinition } from "../engine/types/index.ts";
import { InternalError } from "../errors/index.ts";
import { toSnakeCase } from "../utils/case.ts";
import type { DbRunner } from "./connection.ts";
import { resolveTableName } from "./entity-table-meta.ts";
import { toPostgresArrayLiteral } from "./queries/postgres-array-literal.ts";
import { executeRawQuery, executeRawQueryRead } from "./queries/raw-sql.ts";
import { runInSystemRowLevelSecurityScope } from "./row-level-security-scope.ts";
import { columnNamesOf, tableExists } from "./schema-inspection.ts";
import { quoteIdent } from "./sql-identifier.ts";

export async function nullBlindIndexesForSubject(
  db: DbRunner,
  features: ReadonlyMap<string, FeatureDefinition>,
  subjectKey: string,
): Promise<void> {
  return runInSystemRowLevelSecurityScope(
    "blind index nulling for a forgotten subject spans tenants",
    async () => {
      const likePattern = subjectCiphertextLikePattern(subjectKey);
      const candidates: { tableName: string; lookupable: readonly string[] }[] = [];
      for (const feature of features.values()) {
        for (const [entityName, entity] of Object.entries(feature.entities ?? {})) {
          const lookupable = collectLookupableFields(entity);
          if (lookupable.length === 0) continue;
          // No featureName prefix — the dispatcher builds entity tables without
          // one (buildEntityTable with no featureName option), the sweep has to
          // hit the same names.
          candidates.push({
            tableName: resolveTableName(entityName, entity, undefined),
            lookupable,
          });
        }
      }
      // Skip entities whose projection was never migrated — same class as
      // subjectRowExistsInTenant. A throw here runs AFTER eraseKey
      // in forget-subject and would leave deterministic bidx columns still
      // linkable. One batched existence query instead of one
      // roundtrip per entity.
      const existing = await existingTableNames(
        db,
        candidates.map((c) => c.tableName),
      );
      for (const { tableName, lookupable } of candidates) {
        if (!existing.has(tableName)) continue;
        // Same hazard for a migrated table that predates a later-added
        // lookupable field: skip fields whose columns are missing instead of
        // aborting the sweep for the remaining ones.
        const columns = await columnNamesOf(db, tableName);
        for (const fieldName of lookupable) {
          const snake = toSnakeCase(fieldName);
          if (!columns.has(snake) || !columns.has(`${snake}_bidx`)) continue;
          await executeRawQuery(
            db,
            `UPDATE ${quoteIdent(tableName)} SET ${quoteIdent(`${snake}_bidx`)} = NULL WHERE ${quoteIdent(snake)} LIKE $1`,
            [likePattern],
          );
        }
      }
    },
  );
}

// Fields declared personal { of, whenAbsent: "self" } were encrypted under the row's
// record key while the owner was empty; the created event keeps that ciphertext after the
// owner is set. Forgetting the owner must erase those record keys too.
// Soft-deleted rows count (their events remain); rows already hard-deleted are not found.
// pii/record-key-one-owner keeps each such key to that one owner's data, so erasing it reaches no other subject.
export type OwnedRecordSubject = {
  readonly subject: Extract<SubjectId, { kind: "record" }>;
  readonly tenantId: TenantId;
};

export async function recordSubjectsOwnedByUser(
  db: DbRunner,
  features: ReadonlyMap<string, FeatureDefinition>,
  userId: string,
): Promise<readonly OwnedRecordSubject[]> {
  return runInSystemRowLevelSecurityScope(
    "owned record subjects of a forgotten user span tenants",
    async () => {
      const candidates: {
        entityName: string;
        tableName: string;
        ownerColumns: readonly string[];
      }[] = [];
      for (const feature of features.values()) {
        for (const [entityName, entity] of Object.entries(feature.entities ?? {})) {
          const ownerColumns = new Set<string>();
          for (const field of Object.values(entity.fields)) {
            if ("userOwned" in field && field.userOwned?.whenAbsent === "self") {
              ownerColumns.add(toSnakeCase(field.userOwned.ownerField));
            }
          }
          if (ownerColumns.size === 0) continue;
          candidates.push({
            entityName,
            tableName: resolveTableName(entityName, entity, undefined),
            ownerColumns: [...ownerColumns],
          });
        }
      }
      const existing = await existingTableNames(
        db,
        candidates.map((c) => c.tableName),
      );
      const owned: OwnedRecordSubject[] = [];
      for (const { entityName, tableName, ownerColumns } of candidates) {
        if (!existing.has(tableName)) continue;
        const columns = await columnNamesOf(db, tableName);
        const present = ownerColumns.filter((column) => columns.has(column));
        if (present.length === 0) continue;
        const ownerMatch = present.map((column) => `${quoteIdent(column)}::text = $1`).join(" OR ");
        const rows = await executeRawQueryRead<{ id: string; tenant_id: string }>(
          db,
          `SELECT id::text AS id, tenant_id::text AS tenant_id FROM ${quoteIdent(tableName)} WHERE ${ownerMatch}`,
          [userId],
        );
        for (const row of rows) {
          const tenantId = parseTenantId(row.tenant_id);
          if (tenantId === null) {
            throw new InternalError({
              message: `[blind-index-cleanup] ${tableName} row ${row.id} has no parseable tenant_id`,
            });
          }
          owned.push({ subject: { kind: "record", entity: entityName, id: row.id }, tenantId });
        }
      }
      return owned;
    },
  );
}

async function existingTableNames(
  db: DbRunner,
  tableNames: readonly string[],
): Promise<ReadonlySet<string>> {
  if (tableNames.length === 0) return new Set();
  const rows = await executeRawQueryRead<{ name: string }>(
    db,
    `SELECT t.name FROM unnest($1::text[]) AS t(name) WHERE to_regclass('public.' || quote_ident(t.name)) IS NOT NULL`,
    [toPostgresArrayLiteral(tableNames)],
  );
  return new Set(rows.map((r) => r.name));
}

// Tenant-scope oracle for crypto-shredding's forget-subject: a
// "user"-kind subject id is often not a real user (share-token recipient,
// email subscriber, ...) — those entities self-own their PII (`pii: true`,
// i.e. their own row id IS the subject) and carry a real tenant_id,
// unlike read_users (systemStream, tenant_id always SYSTEM_TENANT_ID). This
// checks whether the subject row lives in the given tenant, so a tenant-
// scoped DPO can still forget subjects it truly owns without needing a
// tenant-membership row (which only exists for real users).
//
// Invariant: `id` must never be client-settable on self-PII entities — the
// framework create path strips client ids; app write paths MUST do the same
// or a DPO could plant a foreign subject id in their tenant and pass this
// oracle. Upgrade path: require an event-store provenance check
// (`aggregate_id = subjectId` under the actor tenant) when apps need
// client-supplied ids.
export async function subjectRowExistsInTenant(
  db: DbRunner,
  features: ReadonlyMap<string, FeatureDefinition>,
  subjectId: string,
  tenantId: string,
): Promise<boolean> {
  return runInSystemRowLevelSecurityScope("subject existence check spans tenants", async () => {
    // Prefetch which self-PII projection tables actually exist — probing a
    // missing relation used to throw (and get swallowed), which both hid
    // real schema bugs and risked poisoning the driver connection for the
    // rest of the forget TX.
    const candidateTables: string[] = [];
    for (const feature of features.values()) {
      for (const [entityName, entity] of Object.entries(feature.entities ?? {})) {
        const hasSelfPiiField = Object.values(entity.fields).some(isSelfPiiField);
        if (!hasSelfPiiField) continue;
        // Subject ids are uuids; comparing one to a serial id column makes
        // postgres throw (invalid input syntax for integer) mid forget-TX.
        if (entity.idType === "serial") continue;
        candidateTables.push(resolveTableName(entityName, entity, undefined));
      }
    }
    const existing = new Set<string>();
    for (const tableName of candidateTables) {
      const rows = await executeRawQueryRead<{ exists: boolean }>(
        db,
        `SELECT to_regclass(quote_ident($1)) IS NOT NULL AS exists`,
        [tableName],
      );
      if (rows[0]?.exists === true) existing.add(tableName);
    }
    for (const tableName of candidateTables) {
      if (!existing.has(tableName)) continue;
      const rows = await executeRawQueryRead(
        db,
        `SELECT 1 FROM ${quoteIdent(tableName)} WHERE id = $1 AND tenant_id = $2 LIMIT 1`,
        [subjectId, tenantId],
      );
      if (rows.length > 0) return true;
    }
    return false;
  });
}

// Tighter than subjectRowExistsInTenant: the record subject names its own
// entity, so this is a single-table lookup instead of a self-PII scan
// across the whole registry.
//
// Invariant: sound only because `id` is a single-column PK per entity
// table (globally unique, unspoofable via a client-supplied explicitId
// at create) — a composite PK or shared table would break this.
export async function recordRowExistsInTenant(
  db: DbRunner,
  features: ReadonlyMap<string, FeatureDefinition>,
  entityName: string,
  recordId: string,
  tenantId: string,
): Promise<boolean> {
  return runInSystemRowLevelSecurityScope("record existence check spans tenants", async () => {
    const entity = findEntity(features, entityName);
    if (!entity) return false;
    const tableName = resolveTableName(entityName, entity, undefined);
    if (!(await tableExists(db, tableName))) return false;
    const rows = await executeRawQueryRead(
      db,
      `SELECT 1 FROM ${quoteIdent(tableName)} WHERE id = $1 AND tenant_id = $2 LIMIT 1`,
      [recordId, tenantId],
    );
    return rows.length > 0;
  });
}

// Provenance fallback for record subjects whose projection row is gone (hard
// delete) or that have no registered entity at all (custom aggregates): the
// event stream still names the owning tenant. The unique index is per tenant
// and the subject key is global, so another tenant could open a stream under
// the same aggregate id; any foreign event voids the proof.
export async function recordEventsOwnedExclusivelyByTenant(
  db: DbRunner,
  aggregateType: string,
  aggregateId: string,
  tenantId: string,
): Promise<boolean> {
  return runInSystemRowLevelSecurityScope(
    "record event ownership check spans tenants",
    async () => {
      const rows = await executeRawQueryRead(
        db,
        `SELECT 1 FROM "kumiko_events" WHERE aggregate_type = $1 AND aggregate_id = $2::uuid AND tenant_id = $3::uuid
       AND NOT EXISTS (SELECT 1 FROM "kumiko_events" WHERE aggregate_type = $1 AND aggregate_id = $2::uuid AND tenant_id <> $3::uuid)
     LIMIT 1`,
        [aggregateType, aggregateId, tenantId],
      );
      return rows.length > 0;
    },
  );
}

// Owning tenant of a record subject's row, for callers that must evaluate
// tenant-scoped policy for the row's real owner (not the acting user's tenant).
export async function recordRowOwningTenantId(
  db: DbRunner,
  features: ReadonlyMap<string, FeatureDefinition>,
  entityName: string,
  recordId: string,
): Promise<string | undefined> {
  return runInSystemRowLevelSecurityScope("record owner lookup spans tenants", async () => {
    const entity = findEntity(features, entityName);
    if (!entity) return undefined;
    const tableName = resolveTableName(entityName, entity, undefined);
    if (!(await tableExists(db, tableName))) return undefined;
    const rows = await executeRawQueryRead<{ tenant_id: string }>(
      db,
      `SELECT tenant_id FROM ${quoteIdent(tableName)} WHERE id = $1 LIMIT 1`,
      [recordId],
    );
    return rows[0]?.tenant_id;
  });
}

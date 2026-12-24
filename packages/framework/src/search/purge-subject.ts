// Purge derived search documents for an erased PII subject.
//
// Meili holds the plaintext that createSearchEventConsumer decrypted into the index, and erasing
// the key does not touch it. The erasure runs in the forget transaction before the key is erased
// (eraseSubjectData), while the ciphertext still names its subject. Discovery is dual-path:
//   1. Ownership: pii self-id / userOwned.ownerField / tenantOwned.tenantId
//      (survives anonymize hooks that overwrite ciphertext with plaintext).
//   2. Ciphertext LIKE prefix (same as nullBlindIndexesForSubject) for rows
//      that still carry the subject key in encrypted columns.

import { subjectCiphertextLikePattern } from "../crypto/ciphertext-pattern.ts";
import { isSelfPiiField } from "../crypto/is-self-pii-field.ts";
import type { SubjectId } from "../crypto/kms-adapter.ts";
import { collectSearchableSubjectFields, isRecordKeyedField } from "../crypto/subject-resolver.ts";
import type { DbRunner } from "../db/connection.ts";
import { resolveTableName } from "../db/entity-table-meta.ts";
import { selectConsumerForUpdate } from "../db/queries/event-consumer.ts";
import { executeRawQueryRead } from "../db/queries/raw-sql.ts";
import { columnNamesOf, tableExists } from "../db/schema-inspection.ts";
import { quoteIdent } from "../db/sql-identifier.ts";
import type { EntityDefinition } from "../engine/types/fields.ts";
import type { EntityId } from "../engine/types/identifiers.ts";
import type { FeatureDefinition } from "../engine/types/index.ts";
import { SHARED_INSTANCE_SENTINEL } from "../pipeline/event-consumer-state.ts";
import { SEARCH_CONSUMER_NAME } from "../pipeline/search-consumer.ts";
import { toSnakeCase } from "../utils/case.ts";
import type { SearchAdapter } from "./types.ts";

type Field = EntityDefinition["fields"][string];
// Appends the value to the statement's params and returns its placeholder.
type Bind = (value: unknown) => string;

function userOwnershipClauses(fields: readonly Field[], userId: string, bind: Bind): string[] {
  const columns = fields.flatMap((field) => {
    if ("userOwned" in field && field.userOwned !== undefined) {
      return [toSnakeCase(field.userOwned.ownerField)];
    }
    return isSelfPiiField(field) ? ["id"] : [];
  });
  return [...new Set(columns)].map((column) => `${quoteIdent(column)} = ${bind(userId)}`);
}

function tenantOwnershipClauses(fields: readonly Field[], tenantId: string, bind: Bind): string[] {
  const isTenantOwned = fields.some(
    (field) => "tenantOwned" in field && field.tenantOwned === true,
  );
  return isTenantOwned ? [`${quoteIdent("tenant_id")} = ${bind(tenantId)}`] : [];
}

function recordOwnershipClauses(fields: readonly Field[], recordId: string, bind: Bind): string[] {
  let isRecordOwned = false;
  const ownerColumns = new Set<string>();
  for (const field of fields.filter((f) => isRecordKeyedField(f))) {
    if ("recordOwned" in field && field.recordOwned === true) {
      isRecordOwned = true;
    } else if ("userOwned" in field && field.userOwned !== undefined) {
      ownerColumns.add(toSnakeCase(field.userOwned.ownerField));
    }
  }
  if (!isRecordOwned && ownerColumns.size === 0) return [];

  const idMatches = `${quoteIdent("id")} = ${bind(recordId)}`;
  // whenAbsent: "self" keys a row on itself only while its owner is empty
  const whileOwnerless = [...ownerColumns].map(
    (column) =>
      `(${idMatches} AND (${quoteIdent(column)} IS NULL OR ${quoteIdent(column)}::text = ''))`,
  );
  return isRecordOwned ? [idMatches, ...whileOwnerless] : whileOwnerless;
}

// OR clauses for rows owned by `subject` (id / ownerField / tenant_id).
function ownershipClauses(
  fields: readonly Field[],
  entityName: string,
  subject: SubjectId,
  bind: Bind,
): string[] {
  switch (subject.kind) {
    case "user":
      return userOwnershipClauses(fields, subject.userId, bind);
    case "tenant":
      return tenantOwnershipClauses(fields, subject.tenantId, bind);
    case "record":
      return entityName === subject.entity ? recordOwnershipClauses(fields, subject.id, bind) : [];
    default: {
      const exhaustiveCheck: never = subject;
      throw new Error(`Unhandled subject kind: ${JSON.stringify(exhaustiveCheck)}`);
    }
  }
}

type SubjectMatch = { readonly likePattern: string; readonly subject: SubjectId | undefined };

function subjectPredicate(
  [entityName, entity]: readonly [string, EntityDefinition],
  fieldNames: readonly string[],
  { likePattern, subject }: SubjectMatch,
): { sql: string; params: unknown[] } {
  const params: unknown[] = [];
  const bind: Bind = (value) => `$${params.push(value)}`;
  const like = bind(likePattern);
  const ciphertext = fieldNames
    .map((f) => `${quoteIdent(toSnakeCase(f))} LIKE ${like}`)
    .join(" OR ");
  const fields = fieldNames.flatMap((name) => entity.fields[name] ?? []);
  const owned = subject ? ownershipClauses(fields, entityName, subject, bind) : [];
  const anyOwned = owned.length > 0 ? ` OR (${owned.join(" OR ")})` : "";
  return { sql: `(${ciphertext})${anyOwned}`, params };
}

type MatchedRow = { id: string; tenant_id: string };

const PURGE_BATCH_SIZE = 500;

async function collectMatchingRows(
  db: DbRunner,
  tableName: string,
  { sql, params }: { readonly sql: string; readonly params: readonly unknown[] },
): Promise<readonly MatchedRow[]> {
  const rows: MatchedRow[] = [];
  let lastId: string | undefined;
  for (;;) {
    // Keyset, not OFFSET: rows deleted or changed while the loop runs must not shift the window.
    const afterLastId =
      lastId === undefined ? "" : ` AND ${quoteIdent("id")} > $${params.length + 1}`;
    const page = await executeRawQueryRead<MatchedRow>(
      db,
      `SELECT id, tenant_id FROM ${quoteIdent(tableName)} WHERE (${sql})${afterLastId}
        ORDER BY ${quoteIdent("id")} ASC
        LIMIT ${PURGE_BATCH_SIZE}`,
      lastId === undefined ? params : [...params, lastId],
    );
    rows.push(...page);
    lastId = page.at(-1)?.id;
    if (page.length < PURGE_BATCH_SIZE) return rows;
  }
}

async function matchingRowsOfEntity(
  db: DbRunner,
  named: readonly [string, EntityDefinition],
  match: SubjectMatch,
): Promise<readonly MatchedRow[]> {
  const [entityName, entity] = named;
  const declaredFields = collectSearchableSubjectFields(entity);
  if (declaredFields.length === 0) return [];
  const tableName = resolveTableName(entityName, entity, undefined);
  // Same post-eraseKey hazard as nullBlindIndexesForSubject: a mounted feature without its
  // migration must not abort the purge (and the audit event after it).
  if (!(await tableExists(db, tableName))) return [];
  // A migrated table can still lack a later-added searchable column.
  const columns = await columnNamesOf(db, tableName);
  const fields = declaredFields.filter((f) => columns.has(toSnakeCase(f)));
  if (fields.length === 0) return [];
  return collectMatchingRows(db, tableName, subjectPredicate(named, fields, match));
}

export async function purgeSearchDocumentsForSubject(
  db: DbRunner,
  features: ReadonlyMap<string, FeatureDefinition>,
  search: SearchAdapter,
  subjectKey: string,
  /** When set, also match rows by ownership — needed after anonymize rewrites ciphertext. */
  subject?: SubjectId,
): Promise<void> {
  const match = { likePattern: subjectCiphertextLikePattern(subjectKey), subject };
  const entities = [...features.values()].flatMap((f) => Object.entries(f.entities ?? {}));
  const documents = new Map<string, { tenantId: string; entityType: string; entityId: EntityId }>();
  for (const named of entities) {
    const [entityType] = named;
    const rows = await matchingRowsOfEntity(db, named, match);
    for (const { id, tenant_id: tenantId } of rows) {
      documents.set(`${tenantId}:${entityType}:${id}`, { tenantId, entityType, entityId: id });
    }
  }

  for (const [tenantId, ofTenant] of Map.groupBy(documents.values(), (d) => d.tenantId)) {
    const items = ofTenant.map(({ entityType, entityId }) => ({ entityType, entityId }));
    if (search.removeBatch) {
      await search.removeBatch(tenantId, items);
    } else {
      for (const item of items) {
        await search.remove(tenantId, item.entityType, item.entityId);
      }
    }
  }
}

/**
 * The purge next to `eraseKey`. A turn of the search consumer that decrypted before the erase may
 * still write plaintext, so this waits for it to end and keeps the next turn waiting until `db`
 * commits. Run it before the erase when the caller repeats everything after a failed purge.
 */
export async function purgeSearchDocumentsAfterConsumerTurn(
  ...args: Parameters<typeof purgeSearchDocumentsForSubject>
): Promise<void> {
  const [db] = args;
  await selectConsumerForUpdate(db, SEARCH_CONSUMER_NAME, SHARED_INSTANCE_SENTINEL);
  await purgeSearchDocumentsForSubject(...args);
}

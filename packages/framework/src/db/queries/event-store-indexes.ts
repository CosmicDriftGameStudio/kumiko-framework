import { createFallbackLogger } from "../../logging/utils.ts";
import {
  constraintOf,
  isLockNotAvailable,
  isTableAlreadyExists,
  isUniqueViolation,
} from "../pg-error.ts";
import type { AnyDb } from "../query.ts";
import { asRawClient } from "../query.ts";
import { innerOfScopedRunner, outsideRowLevelSecurityScope } from "../row-level-security-scope.ts";
import { withoutStatementTimeout } from "../statement-timeout.ts";

const log = createFallbackLogger("event-store");

const IDEMPOTENCY_INDEX_NAME = "events_idempotency_uq";
export const MEMBERSHIP_PAYLOAD_TENANT_INDEX_NAME = "events_membership_payload_tenant_idx";
export const MEMBERSHIP_PAYLOAD_USER_INDEX_NAME = "events_membership_payload_user_idx";
export const TENANT_ID_INDEX_NAME = "events_tenant_id_idx";
export const CREATED_AT_INDEX_NAME = "events_created_at_idx";
export const AGGREGATE_TYPE_ID_INDEX_NAME = "events_aggregate_type_id_idx";
export const TYPE_ID_INDEX_NAME = "events_type_id_idx";

// undefined = index doesn't exist at all (nothing to drop, CREATE below
// handles it); false = exists but INVALID (crashed mid-build, needs DROP +
// rebuild); true = exists and valid.
async function indexValidity(
  client: ReturnType<typeof asRawClient>,
  indexName: string,
): Promise<boolean | undefined> {
  const rows = await client.unsafe<{ indisvalid?: boolean }>(
    `SELECT i.indisvalid FROM pg_class c JOIN pg_index i ON i.indexrelid = c.oid ` +
      `WHERE c.relname = $1 AND i.indrelid = '"kumiko_events"'::regclass`,
    [indexName],
  );
  return rows[0]?.indisvalid;
}

async function dropIndexIfInvalid(
  client: ReturnType<typeof asRawClient>,
  indexName: string,
): Promise<void> {
  if ((await indexValidity(client, indexName)) === false) {
    await client.unsafe(`DROP INDEX CONCURRENTLY IF EXISTS "${indexName}"`);
  }
}

// Tenant-scoped partial unique index over metadata.idempotencyKey.
// Expression index straight on the jsonb column — no dedicated key column,
// so it needs no INSERT-path change and covers admin-api's raw appends too
// (same metadata jsonb). CREATE ... IF NOT EXISTS makes this safe to call
// on every boot, same "ensure" pattern as ensureSnapshotVersionColumn: heals
// installs that predate the index without a table rebuild.
//
// CONCURRENTLY (not a plain CREATE): a non-concurrent build takes a SHARE
// lock for the full table scan on kumiko_events — the hottest table in the
// framework — blocking every append() for however long that scan takes on
// an existing installation's event history. CONCURRENTLY avoids that at the
// cost of needing to tolerate two failure modes a plain build doesn't have.
// Neither CREATE nor DROP ... CONCURRENTLY may run inside a transaction —
// no caller of this function (dev-server, schema-cli.ts, stack/db.ts) may
// wrap it in one, or Postgres raises 25001.
//
// Index DDL carries no tenant data and CONCURRENTLY cannot run in a transaction, so both the pinned runner and the ambient scope are left.
export function ensureIdempotencyKeyIndex(db: AnyDb): Promise<void> {
  return outsideRowLevelSecurityScope(() =>
    withoutStatementTimeout(innerOfScopedRunner(db) ?? db, buildIdempotencyKeyIndex),
  );
}

async function buildIdempotencyKeyIndex(db: AnyDb): Promise<void> {
  const client = asRawClient(db);

  try {
    // 1) A prior CONCURRENTLY build that got killed mid-flight (crash, deploy
    //    restart) leaves an INVALID index: the catalog entry exists, so
    //    IF NOT EXISTS below would silently skip forever, but the index is
    //    incomplete and not plannable for queries — it does NOT mean the
    //    constraint enforces nothing; Postgres keeps maintaining an INVALID
    //    index on every insert, it just refuses to use it for planning.
    //    Detect + rebuild it. Scoped to kumiko_events specifically (indrelid),
    //    not just the relname, so a same-named index in another schema can't
    //    false-positive this DROP.
    await dropIndexIfInvalid(client, IDEMPOTENCY_INDEX_NAME);

    await client.unsafe(
      `CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "events_idempotency_uq" ON "kumiko_events" ` +
        `("tenant_id", (("metadata"->>'idempotencyKey'))) ` +
        `WHERE "metadata"->>'idempotencyKey' IS NOT NULL`,
    );
  } catch (e) {
    if (isBenignConcurrentIndexBuildRace(e)) {
      // "Benign" only means the losing side of a race, not that the index
      // actually landed valid — a lock_timeout on the CREATE (55P03) backs
      // off the same way a genuine duplicate-build race does, but leaves no
      // valid index at all. Re-check before declaring victory instead of
      // trusting the error class alone.
      // skip: sibling pod already built a valid index — this race loser is done.
      if ((await indexValidity(client, IDEMPOTENCY_INDEX_NAME)) === true) return;
      log.warn(
        `ensureIdempotencyKeyIndex: backed off on a "benign" race but ` +
          `"events_idempotency_uq" is still missing/invalid afterward — likely a ` +
          `lock_timeout during CREATE INDEX CONCURRENTLY, not an actual winner/loser race.`,
        { err: e },
      );
      throw e;
    }
    throw duplicateIdempotencyKeyErrorOr(e);
  }
}

// Plain (non-unique) kumiko_events indexes that older installs get on boot (CONCURRENTLY, INVALID ones rebuilt).
// forget-cleanup reads membership history by payload tenantId/userId, not the tenant_id column: cross-tenant SystemAdmin adds land under the actor's tenant.
// Type-wide id-cursor scans (streamAllEventsByType, projection rebuild, PII backfill) read by (aggregate_type, id).
const SECONDARY_EVENT_INDEXES: ReadonlyArray<{
  readonly name: string;
  readonly definition: string;
}> = [
  {
    name: MEMBERSHIP_PAYLOAD_TENANT_INDEX_NAME,
    definition: `((("payload"->>'tenantId'))) WHERE "aggregate_type" = 'tenant-membership'`,
  },
  {
    name: MEMBERSHIP_PAYLOAD_USER_INDEX_NAME,
    definition: `((("payload"->>'userId'))) WHERE "aggregate_type" = 'tenant-membership'`,
  },
  { name: TENANT_ID_INDEX_NAME, definition: `("tenant_id", "id")` },
  { name: CREATED_AT_INDEX_NAME, definition: `("created_at")` },
  { name: AGGREGATE_TYPE_ID_INDEX_NAME, definition: `("aggregate_type", "id")` },
  { name: TYPE_ID_INDEX_NAME, definition: `("type", "id")` },
];

export function ensureSecondaryEventIndexes(db: AnyDb): Promise<void> {
  return outsideRowLevelSecurityScope(() =>
    withoutStatementTimeout(innerOfScopedRunner(db) ?? db, buildSecondaryEventIndexes),
  );
}

async function buildSecondaryEventIndexes(db: AnyDb): Promise<void> {
  const client = asRawClient(db);
  for (const index of SECONDARY_EVENT_INDEXES) {
    await buildSecondaryEventIndex(client, index);
  }
}

async function buildSecondaryEventIndex(
  client: ReturnType<typeof asRawClient>,
  index: (typeof SECONDARY_EVENT_INDEXES)[number],
): Promise<void> {
  try {
    await dropIndexIfInvalid(client, index.name);
    await client.unsafe(
      `CREATE INDEX CONCURRENTLY IF NOT EXISTS "${index.name}" ON "kumiko_events" ${index.definition}`,
    );
  } catch (e) {
    const lostRace = isBenignConcurrentIndexBuildRace(e);
    // skip: sibling pod already built a valid index — this race loser is done.
    if (lostRace && (await indexValidity(client, index.name)) === true) return;
    throw e;
  }
}

// Two pods booting concurrently against the same DB (rolling deploy): both
// see the index missing/invalid and both start a DROP/CREATE CONCURRENTLY
// build. The loser typically does NOT get the plain duplicate-relation
// no-op IF NOT EXISTS normally gives — it can instead see a unique-violation
// on Postgres' own pg_class catalog insert (23505, constraint
// pg_class_relname_nsp_index) or a lock-not-available (55P03) from the
// racing DDL. Both are benign: the other pod's build wins and this one just
// backs off. A 23505 against "events_idempotency_uq" itself is NOT this
// race — see duplicateIdempotencyKeyErrorOr.
function isBenignConcurrentIndexBuildRace(e: unknown): boolean {
  if (isTableAlreadyExists(e) || isLockNotAvailable(e)) return true;
  return isUniqueViolation(e) && constraintOf(e) === "pg_class_relname_nsp_index";
}

// A 23505 against "events_idempotency_uq" means real duplicate
// metadata->>'idempotencyKey' values for the same tenant already exist —
// CONCURRENTLY still enforces uniqueness on live inserts against the
// not-yet-valid index. That needs an operator to find + resolve the
// duplicates, not a crash-loop on every subsequent boot, so re-throw a
// distinguishable error instead of the raw driver error.
function duplicateIdempotencyKeyErrorOr(e: unknown): unknown {
  if (isUniqueViolation(e) && constraintOf(e) === "events_idempotency_uq") {
    return new Error(
      "ensureIdempotencyKeyIndex: duplicate metadata->>'idempotencyKey' values exist for at least " +
        "one tenant in kumiko_events — CREATE UNIQUE INDEX CONCURRENTLY cannot complete. Find and " +
        "resolve the duplicate idempotencyKey rows, then restart to retry.",
      { cause: e },
    );
  }
  return e;
}

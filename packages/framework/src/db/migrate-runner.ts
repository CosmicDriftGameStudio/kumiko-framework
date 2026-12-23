// Migration runner: applies checked-in SQL files to a database.
// Replaces `drizzle-kit migrate` as a runtime component.
//
// **NO-MAGIC-ON-DATA core principle** (see drizzle-replacement.md):
//   - The runner reads ONLY checked-in `<dir>/*.sql` files.
//   - It does not reach back to EntityDefinition at runtime.
//   - It does not auto-apply on app boot — a deploy script or init container
//     invokes `kumiko migrate apply` as a separate step.
//   - Schema drift is detected fail-loudly through checksum mismatches.
//
// Tracking table: `_kumiko_migrations(id, applied_at, checksum)`. `id` is the
// filename without the `.sql` suffix. The checksum is the sha256 hash of the
// file content at apply time. If an already-applied file is edited, the next
// apply fails with a clear error (production databases contain the old SQL —
// editing it makes production state inconsistent with committed state).

import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import type { DbConnection, DbRunner } from "./connection.ts";
import { pendingRebuildsCreateStatement } from "./pending-rebuilds-table.ts";
import { isLockNotAvailable } from "./pg-error.ts";
import { applyRowLevelSecurityScope } from "./queries/rls-scope.ts";
import {
  asRawClient,
  hasBegin,
  type RawClient,
  type RawClientWithBegin,
  type ReservedClient,
} from "./query.ts";
import { readRebuildMarker } from "./rebuild-marker.ts";
import { systemRowLevelSecurityScope } from "./row-level-security-scope.ts";
import { splitSqlStatements } from "./split-sql-statements.ts";

export type Migration = {
  readonly id: string; // filename without .sql
  readonly checksum: string; // sha256 hex of the file content
  readonly statements: readonly string[];
};

export type AppliedMigration = {
  readonly id: string;
  readonly checksum: string;
};

export type ApplyResult = {
  readonly applied: readonly string[];
  readonly skipped: readonly string[];
};

// A migration that waits longer for a table lock (a long query or open transaction on the
// table) fails instead of hanging the deploy; statement_timeout is 0 for the runner.
export const DEFAULT_MIGRATION_LOCK_TIMEOUT_MS = 10_000;

export type RunMigrationsOptions = {
  readonly lockTimeoutMs?: number;
  // Tables to queue for a projection rebuild together with the migration's tracking row, in the
  // same transaction: a later failing file or a crash cannot separate "applied" from "queued".
  readonly rebuildTablesFor?: (migrationId: string) => readonly string[];
};

const QUEUE_PENDING_REBUILD_SQL = `INSERT INTO "kumiko_pending_rebuilds" ("table_name", "migration_id") VALUES ($1, $2) ON CONFLICT ("table_name") DO UPDATE SET "migration_id" = EXCLUDED."migration_id"`;

export class MigrationLockTimeoutError extends Error {
  constructor(
    public readonly migrationId: string,
    public readonly lockTimeoutMs: number,
    cause: unknown,
  ) {
    super(
      `Migration "${migrationId}" could not get a table lock within ${lockTimeoutMs}ms. ` +
        `Another session holds a conflicting lock (long query or open transaction); ` +
        `retry once it finished.`,
      { cause },
    );
    this.name = "MigrationLockTimeoutError";
  }
}

// Stops two pods booting at the same time from both applying: the second blocks until the
// first finishes.
export const MIGRATION_ADVISORY_LOCK_KEY = 0x6b756d69; // "kumi" in ASCII

const MIGRATIONS_TABLE_DDL = `
CREATE TABLE IF NOT EXISTS "_kumiko_migrations" (
  "id" text PRIMARY KEY NOT NULL,
  "checksum" text NOT NULL,
  "applied_at" timestamptz NOT NULL DEFAULT now()
)
`.trim();

function sha256Hex(content: string): string {
  return createHash("sha256").update(content).digest("hex");
}

function sqlFilesIn(dir: string): readonly string[] {
  return readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .sort();
}

// Reads <dir>/*.sql, sorted lexically (e.g. 0001_init.sql, 0002_add_locale.sql),
// returns Migration[] with id + checksum + statements. `preprocess` is an
// optional hook applied to each file's raw content before splitting/hashing
// — used by replayMigrationsDir to expand its DESTRUCTIVE-marker comments
// without a second, drifting copy of this file-discovery logic.
export function loadMigrationsFromDir(
  dir: string,
  preprocess?: (sql: string) => string,
): readonly Migration[] {
  return sqlFilesIn(dir).map((file) => {
    const raw = readFileSync(join(dir, file), "utf8");
    const content = preprocess ? preprocess(raw) : raw;
    return {
      id: file.replace(/\.sql$/, ""),
      checksum: sha256Hex(content),
      statements: splitSqlStatements(content),
    };
  });
}

// Raw file texts in migration order, comments intact (loadMigrationsFromDir
// strips them) — the retired-table scan reads them for DESTRUCTIVE markers.
export function readMigrationSqlTexts(dir: string): readonly string[] {
  if (!existsSync(dir)) return [];
  return sqlFilesIn(dir).map((file) => readFileSync(join(dir, file), "utf8"));
}

// Stricter than asRawClient on purpose: a direct handle must also offer
// begin(), because runMigrations wraps every file in a transaction. Handles
// without it fall through to the drizzle wrappers and otherwise fail here,
// before any SQL runs, with the migrate-runner message.
function migrationClient(db: DbRunner): RawClientWithBegin {
  for (const candidate of [
    db,
    propertyOf(db, "$client"),
    propertyOf(propertyOf(db, "session"), "client"),
  ]) {
    if (typeof propertyOf(candidate, "unsafe") !== "function") continue;
    const client = asRawClient(candidate);
    if (hasBegin(client)) return client;
  }
  throw new Error(
    "migrate-runner: db argument has no .unsafe() and .begin() (need a Bun.SQL pool or a DbConnection)",
  );
}

async function reserveConnection(db: DbRunner): Promise<ReservedClient> {
  const client = migrationClient(db);
  if (typeof client.reserve !== "function") {
    throw new Error("migrate-runner: db argument has no .reserve() (need a Bun.SQL pool)");
  }
  return client.reserve();
}

export async function fetchAppliedMigrations(
  db: DbConnection,
): Promise<readonly AppliedMigration[]> {
  return fetchAppliedFrom(migrationClient(db));
}

async function fetchAppliedFrom(
  client: Pick<RawClient, "unsafe">,
): Promise<readonly AppliedMigration[]> {
  const result = await client.unsafe<Record<string, unknown>>(
    `SELECT id, checksum FROM "_kumiko_migrations" ORDER BY id`,
  );
  const rows = Array.isArray(result) ? result : [];
  return rows.flatMap(({ id, checksum }) =>
    typeof id === "string" && typeof checksum === "string" ? [{ id, checksum }] : [],
  );
}

export class MigrationChecksumMismatchError extends Error {
  constructor(
    public readonly migrationId: string,
    public readonly expected: string,
    public readonly actual: string,
  ) {
    super(
      `Migration "${migrationId}" was edited after being applied. ` +
        `DB has checksum ${expected.slice(0, 12)}…, file has ${actual.slice(0, 12)}…. ` +
        `Production-DBs already ran the original SQL — editing applied migrations ` +
        `causes schema-drift. Write a NEW migration file instead (NNNN+1_<change>.sql).`,
    );
    this.name = "MigrationChecksumMismatchError";
  }
}

// One transaction for the statements, the tracking row and the rebuild queue: a failing
// statement rolls all of it back, so no partial apply remains stuck in the books.
async function applyInTransaction(
  conn: ReservedClient,
  migration: Migration,
  lockTimeoutMs: number,
  options: RunMigrationsOptions,
): Promise<void> {
  await conn.unsafe("BEGIN");
  try {
    await conn.unsafe(`SET LOCAL lock_timeout = '${Math.trunc(lockTimeoutMs)}ms'`);
    // Transaction-local, so the next migration's BEGIN starts clean; migrations rewrite every tenant's rows.
    await applyRowLevelSecurityScope(conn, systemRowLevelSecurityScope("migration run"));
    for (const statement of migration.statements) {
      await conn.unsafe(statement);
    }
    await conn.unsafe(`INSERT INTO "_kumiko_migrations" ("id", "checksum") VALUES ($1, $2)`, [
      migration.id,
      migration.checksum,
    ]);
    const rebuildTables = options.rebuildTablesFor?.(migration.id) ?? [];
    if (rebuildTables.length > 0) {
      await conn.unsafe(pendingRebuildsCreateStatement());
      for (const tableName of rebuildTables) {
        await conn.unsafe(QUEUE_PENDING_REBUILD_SQL, [tableName, migration.id]);
      }
    }
    await conn.unsafe("COMMIT");
  } catch (e) {
    // A failed ROLLBACK means the session is gone (its lock and tx with it); keep the migration error.
    await conn.unsafe("ROLLBACK").catch(() => undefined);
    throw isLockNotAvailable(e) ? new MigrationLockTimeoutError(migration.id, lockTimeoutMs, e) : e;
  }
}

// The session-level advisory lock and every BEGIN/COMMIT must share one session: pool calls
// may land on different connections, which would leave the lock on a session nobody unlocks.
async function withMigrationLock<T>(
  db: DbConnection,
  run: (conn: ReservedClient) => Promise<T>,
): Promise<T> {
  const conn = await reserveConnection(db);
  try {
    // Server pools cap statement_timeout; a migration (backfill, index build) must not hit it.
    await conn.unsafe("SET statement_timeout = 0");
    // Lock first: CREATE TABLE IF NOT EXISTS is not race-safe, two first-time applies would trip pg_type_typname_nsp_index.
    await conn.unsafe(`SELECT pg_advisory_lock(${MIGRATION_ADVISORY_LOCK_KEY})`);
    try {
      return await run(conn);
    } finally {
      // A dropped session already released its lock; failing here would mask the migration error.
      await conn
        .unsafe(`SELECT pg_advisory_unlock(${MIGRATION_ADVISORY_LOCK_KEY})`)
        .catch(() => undefined);
    }
  } finally {
    // A dead connection fails RESET; the pool drops it, so the migration's own outcome wins.
    await conn.unsafe("RESET statement_timeout").catch(() => undefined);
    await conn.release();
  }
}

// Idempotent: already-applied migrations are skipped, an edited one fails loudly.
export async function runMigrations(
  db: DbConnection,
  migrations: readonly Migration[],
  options: RunMigrationsOptions = {},
): Promise<ApplyResult> {
  const lockTimeoutMs = options.lockTimeoutMs ?? DEFAULT_MIGRATION_LOCK_TIMEOUT_MS;
  // lock_timeout 0 means "wait forever" in Postgres, the opposite of a bound.
  if (!Number.isFinite(lockTimeoutMs) || lockTimeoutMs < 1) {
    throw new RangeError(
      `runMigrations: lockTimeoutMs must be a finite number of at least 1, got ${lockTimeoutMs}`,
    );
  }
  return withMigrationLock(db, async (conn) => {
    await conn.unsafe(MIGRATIONS_TABLE_DDL);
    const checksumById = new Map(
      (await fetchAppliedFrom(conn)).map((a) => [a.id, a.checksum] as const),
    );
    const applied: string[] = [];
    const skipped: string[] = [];
    for (const m of migrations) {
      const previous = checksumById.get(m.id);
      if (previous === undefined) {
        await applyInTransaction(conn, m, lockTimeoutMs, options);
        applied.push(m.id);
      } else if (previous === m.checksum) {
        skipped.push(m.id);
      } else {
        throw new MigrationChecksumMismatchError(m.id, previous, m.checksum);
      }
    }
    return { applied, skipped };
  });
}

// Convenience: loads and runs migrations in one call. Used by the
// `kumiko migrate apply` CLI command and by test setup helpers.
export async function runMigrationsFromDir(db: DbConnection, dir: string): Promise<ApplyResult> {
  const migrations = loadMigrationsFromDir(dir);
  return runMigrations(db, migrations, {
    rebuildTablesFor: (migrationId) => readRebuildMarker(dir, migrationId),
  });
}

export type BaselineResult = {
  readonly marked: readonly string[];
  readonly alreadyTracked: readonly string[];
};

// Marks migrations as applied in `_kumiko_migrations` WITHOUT executing their
// SQL. For adopting an existing DB whose tables already exist — e.g. the
// cutover from the legacy drizzle-kit system, where re-running 0001_init would
// hit CREATE-TABLE conflicts. Idempotent: already-tracked ids are left as-is.
export async function baselineMigrations(
  db: DbConnection,
  migrations: readonly Migration[],
): Promise<BaselineResult> {
  await migrationClient(db).unsafe(MIGRATIONS_TABLE_DDL);
  const tracked = new Set((await fetchAppliedMigrations(db)).map((a) => a.id));
  const client = migrationClient(db);
  const untracked = migrations.filter((m) => !tracked.has(m.id));
  for (const m of untracked) {
    await client.unsafe(
      `INSERT INTO "_kumiko_migrations" ("id", "checksum") VALUES ($1, $2) ON CONFLICT ("id") DO NOTHING`,
      [m.id, m.checksum],
    );
  }
  return {
    marked: untracked.map((m) => m.id),
    alreadyTracked: migrations.filter((m) => tracked.has(m.id)).map((m) => m.id),
  };
}

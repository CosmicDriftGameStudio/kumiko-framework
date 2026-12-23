import { extractPgError } from "../pg-error.ts";
import type { AnyDb } from "../query.ts";
import { asRawClient } from "../query.ts";
import { outsideRowLevelSecurityScope } from "../row-level-security-scope.ts";
import { quoteIdent, quoteLiteral } from "../sql-identifier.ts";
import { withEsMaintenance } from "./es-maintenance.ts";
import { toPostgresArrayLiteral } from "./postgres-array-literal.ts";
import { PROJECTION_REBUILD_SCHEMA } from "./shadow-swap.ts";

// Re-exported for back-compat — the generic DDL helpers moved to ./ddl so
// the prod-boot path (db/table-push.ts, pipeline/event-consumer-state.ts)
// doesn't import from a module named for test-only concerns.
export { alterTableAddColumn, createIndexIfNotExists, executeDdlStatement } from "./ddl.ts";

export const truncateTablesRestartIdentity = (db: AnyDb, tableNames: readonly string[]) =>
  truncateTables(db, tableNames, "RESTART IDENTITY");

export const truncateTablesContinueIdentity = (db: AnyDb, tableNames: readonly string[]) =>
  truncateTables(db, tableNames, "CONTINUE IDENTITY");

async function truncateTables(
  db: AnyDb,
  tableNames: readonly string[],
  identity: "RESTART IDENTITY" | "CONTINUE IDENTITY",
): Promise<void> {
  const quoted = tableNames.map((name) => quoteIdent(name)).join(", ");
  await withEsMaintenance(db, (tx) =>
    asRawClient(tx).unsafe(`TRUNCATE ${quoted} ${identity} CASCADE`),
  );
}

export async function databaseExists(db: AnyDb, dbName: string): Promise<boolean> {
  const rows = await asRawClient(db).unsafe<{ exists?: boolean }>(
    `SELECT EXISTS (SELECT 1 FROM pg_database WHERE datname = $1) AS exists`,
    [dbName],
  );
  return rows[0]?.exists === true;
}

export async function createDatabase(
  db: AnyDb,
  dbName: string,
  templateDbName?: string,
  owner?: string,
): Promise<void> {
  const template = templateDbName === undefined ? "" : ` TEMPLATE ${quoteIdent(templateDbName)}`;
  const ownerClause = owner === undefined ? "" : ` OWNER ${quoteIdent(owner)}`;
  // CREATE/ALTER DATABASE cannot run inside the transaction an enforced pool wraps statements in.
  await outsideRowLevelSecurityScope(() =>
    asRawClient(db).unsafe(`CREATE DATABASE ${quoteIdent(dbName)}${template}${ownerClause}`),
  );
}

const DUPLICATE_OBJECT = "42710";
const UNIQUE_VIOLATION = "23505";

const INTERNAL_ERROR = "XX000";

const MAX_CAUSE_DEPTH = 8;

// XX000 is Postgres' generic internal error; only the concurrent catalog update counts as a lost race.
// The driver error carrying the message may sit below a wrapper, as for the SQLSTATE.
function messageInCauseChain(error: unknown, needle: string): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < MAX_CAUSE_DEPTH && current instanceof Error; depth++) {
    if (current.message.includes(needle)) return true;
    current = current.cause;
  }
  return false;
}

function isLostRoleRace(error: unknown): boolean {
  const pgError = extractPgError(error);
  if (pgError?.code === DUPLICATE_OBJECT || pgError?.code === UNIQUE_VIOLATION) return true;
  return (
    pgError?.code === INTERNAL_ERROR && messageInCauseChain(error, "tuple concurrently updated")
  );
}

// Parallel workers race on CREATE ROLE and ALTER ROLE; losing either race means the role has the
// attributes and password this call wanted, which is the goal.
export async function createApplicationRole(
  admin: AnyDb,
  role: string,
  password: string,
): Promise<void> {
  const raw = asRawClient(admin);
  const existing = await raw.unsafe(`SELECT 1 FROM pg_roles WHERE rolname = $1`, [role]);
  const attributes = `LOGIN NOSUPERUSER NOBYPASSRLS PASSWORD ${quoteLiteral(password)}`;
  // An earlier run may have created the role with another password, so an existing role is realigned.
  const statement =
    existing.length > 0
      ? `ALTER ROLE ${quoteIdent(role)} ${attributes}`
      : `CREATE ROLE ${quoteIdent(role)} ${attributes}`;
  try {
    await raw.unsafe(statement);
  } catch (error) {
    if (!isLostRoleRace(error)) throw error;
  }
}

export async function transferDatabaseOwnership(
  admin: AnyDb,
  dbName: string,
  owner: string,
): Promise<void> {
  await outsideRowLevelSecurityScope(() =>
    asRawClient(admin).unsafe(`ALTER DATABASE ${quoteIdent(dbName)} OWNER TO ${quoteIdent(owner)}`),
  );
}

const OWNED_SCHEMA_PUBLIC = "public";
const OWNED_RELATION_KINDS: Readonly<Record<string, string>> = {
  r: "TABLE",
  p: "TABLE",
  S: "SEQUENCE",
  v: "VIEW",
  m: "MATERIALIZED VIEW",
};

// Run on a connection to the database itself. REASSIGN OWNED fails for a bootstrap superuser, so owners move per relation.
// The rebuild schema is included: a persistent database that already rebuilt as superuser would otherwise refuse the
// application role's next rebuild for lack of CREATE on it.
export async function transferPublicSchemaOwnership(db: AnyDb, owner: string): Promise<void> {
  const raw = asRawClient(db);
  const ownedSchemas = [OWNED_SCHEMA_PUBLIC, PROJECTION_REBUILD_SCHEMA];
  const rebuildSchema = await raw.unsafe(`SELECT 1 FROM pg_namespace WHERE nspname = $1`, [
    PROJECTION_REBUILD_SCHEMA,
  ]);
  if (rebuildSchema.length > 0) {
    await raw.unsafe(
      `ALTER SCHEMA ${quoteIdent(PROJECTION_REBUILD_SCHEMA)} OWNER TO ${quoteIdent(owner)}`,
    );
  }
  const functions = await raw.unsafe<{ signature: string }>(
    `SELECT p.oid::regprocedure::text AS signature
       FROM pg_proc p
       JOIN pg_namespace n ON n.oid = p.pronamespace
       JOIN pg_roles r ON r.oid = p.proowner
      WHERE n.nspname = $2 AND r.rolname <> $1
        AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e')`,
    [owner, OWNED_SCHEMA_PUBLIC],
  );
  for (const { signature } of functions) {
    await raw.unsafe(`ALTER FUNCTION ${signature} OWNER TO ${quoteIdent(owner)}`);
  }
  const relations = await raw.unsafe<{ nspname: string; relname: string; relkind: string }>(
    `SELECT n.nspname, c.relname, c.relkind::text AS relkind
       FROM pg_class c
       JOIN pg_namespace n ON n.oid = c.relnamespace
       JOIN pg_roles r ON r.oid = c.relowner
      WHERE n.nspname = ANY($2::text[]) AND c.relkind IN ('r', 'p', 'S', 'v', 'm') AND r.rolname <> $1
        AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = c.oid AND d.deptype IN ('a', 'i'))`,
    [owner, toPostgresArrayLiteral(ownedSchemas)],
  );
  for (const { nspname, relname, relkind } of relations) {
    const kind = OWNED_RELATION_KINDS[relkind];
    if (kind === undefined) continue;
    await raw.unsafe(
      `ALTER ${kind} ${quoteIdent(nspname)}.${quoteIdent(relname)} OWNER TO ${quoteIdent(owner)}`,
    );
  }
}

export async function renameDatabase(db: AnyDb, fromName: string, toName: string): Promise<void> {
  await outsideRowLevelSecurityScope(() =>
    asRawClient(db).unsafe(
      `ALTER DATABASE ${quoteIdent(fromName)} RENAME TO ${quoteIdent(toName)}`,
    ),
  );
}

export async function listDatabaseNamesWithPrefix(
  db: AnyDb,
  prefix: string,
): Promise<readonly string[]> {
  const rows = await asRawClient(db).unsafe<{ datname: string }>(
    `SELECT datname FROM pg_database WHERE starts_with(datname, $1) ORDER BY datname`,
    [prefix],
  );
  return rows.map((row) => row.datname);
}

// Session-scoped: CREATE DATABASE cannot run inside a transaction, so the
// xact-scoped variant cannot guard it. Released when the session closes.
export async function acquireSessionAdvisoryLock(db: AnyDb, key: string): Promise<void> {
  await asRawClient(db).unsafe(`SELECT pg_advisory_lock(hashtext($1))`, [key]);
}

export async function dropDatabaseIfExists(db: AnyDb, dbName: string): Promise<void> {
  await outsideRowLevelSecurityScope(() =>
    asRawClient(db).unsafe(`DROP DATABASE IF EXISTS ${quoteIdent(dbName)}`),
  );
}

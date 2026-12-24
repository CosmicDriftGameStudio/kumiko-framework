import type { DbConnection, DbTx } from "./connection.ts";

type UnsafeFn = (s: string, p?: readonly unknown[]) => Promise<readonly Record<string, unknown>[]>;

// The raw postgres `.unsafe(sql, params)` escape hatch lives at different
// depths depending on whether `db` is a DbConnection, a Drizzle session, or
// the bare client. Resolve it once for the low-level inspection queries below.
function resolveUnsafeClient(db: DbConnection | DbTx): UnsafeFn {
  const dbAny = db as unknown as {
    $client?: { unsafe?: UnsafeFn };
    session?: { client?: { unsafe?: UnsafeFn } };
    unsafe?: UnsafeFn;
  };
  const client = dbAny.$client ?? dbAny.session?.client ?? dbAny;
  const fn = client.unsafe;
  if (typeof fn !== "function") {
    throw new Error(
      "resolveUnsafeClient: no `.unsafe(sql, params)` fn on the db connection " +
        "(checked $client, session.client, db itself) — schema-inspection needs the raw postgres escape hatch.",
    );
  }
  return fn;
}

// True when `<fullyQualifiedName>` refers to an existing relation in the
// current database. Thin wrapper over `to_regclass`, which returns NULL
// when the name doesn't resolve — the only postgres query that cheaply
// reports existence without raising an error on a missing relation.
//
// Used by framework-managed tables (events, archived_streams, snapshots,
// projections, event-consumers) whose createX() is called from multiple
// boot paths (setupTestStack, production boot, manual test setups). The
// guard keeps those calls idempotent without having to interpret the
// "already exists" error code.
//
//   if (await tableExists(db, "public.events")) return;
//   await unsafePushTables(db, { events: eventsTable });
export async function tableExists(
  db: DbConnection | DbTx,
  fullyQualifiedName: string,
): Promise<boolean> {
  const unsafe = resolveUnsafeClient(db);
  // SQL-side quote_ident round-trip: unquoted PostgreSQL identifiers are folded case-insensitively
  // (`myWidget` → `mywidget`), while generated DDL preserves the case via
  // `quoteIdent("myWidget")` → `"myWidget"`. quote_ident keeps both sides quoted identically.
  // Schema-qualified names (`public.events`) are quoted one component at a time after splitting.
  const dotIdx = fullyQualifiedName.indexOf(".");
  const [sql, params] =
    dotIdx >= 0
      ? [
          `SELECT to_regclass(quote_ident($1) || '.' || quote_ident($2)) IS NOT NULL AS exists`,
          [fullyQualifiedName.slice(0, dotIdx), fullyQualifiedName.slice(dotIdx + 1)],
        ]
      : [`SELECT to_regclass(quote_ident($1)) IS NOT NULL AS exists`, [fullyQualifiedName]];
  const rows = await unsafe(sql, params);
  return rows[0]?.["exists"] === true;
}

// Every relation kind, so a name counts as taken exactly when `tableExists` would say so.
export async function relationNamesInPublicSchema(
  db: DbConnection | DbTx,
): Promise<ReadonlySet<string>> {
  const unsafe = resolveUnsafeClient(db);
  const rows = await unsafe(
    "SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace " +
      "WHERE n.nspname = 'public'",
  );
  const names = new Set<string>();
  for (const row of rows) {
    const name = row["relname"];
    if (typeof name === "string") names.add(name);
  }
  return names;
}

// Live column names of a `public` table, snake_case as stored. Empty set for a
// non-existent table (callers gate on tableExists first). Used by the schema-
// drift Layer-3 column-diff to catch a migrated-but-incomplete table (a
// snapshot column the physical table is missing) at boot instead of as a
// runtime-500 on the first write.
export async function columnNamesOf(
  db: DbConnection | DbTx,
  tableName: string,
): Promise<ReadonlySet<string>> {
  const unsafe = resolveUnsafeClient(db);
  const rows = await unsafe(
    "SELECT column_name FROM information_schema.columns " +
      "WHERE table_schema = 'public' AND table_name = $1",
    [tableName],
  );
  const names = new Set<string>();
  for (const row of rows) {
    const name = row["column_name"];
    if (typeof name === "string") names.add(name);
  }
  return names;
}

export async function columnNamesByPublicTable(
  db: DbConnection | DbTx,
): Promise<ReadonlyMap<string, ReadonlySet<string>>> {
  const unsafe = resolveUnsafeClient(db);
  const rows = await unsafe(
    "SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = 'public'",
  );
  const columnsByTable = new Map<string, Set<string>>();
  for (const row of rows) {
    const table = row["table_name"];
    const column = row["column_name"];
    if (typeof table !== "string" || typeof column !== "string") continue;
    const columns = columnsByTable.get(table) ?? new Set<string>();
    columnsByTable.set(table, columns.add(column));
  }
  return columnsByTable;
}

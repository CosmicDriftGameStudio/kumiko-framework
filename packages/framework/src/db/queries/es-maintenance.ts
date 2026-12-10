import type { DbRunner } from "../connection.ts";
import type { AnyDb } from "../query.ts";
import { asRawClient, hasBegin } from "../query.ts";
import { isDbRunner } from "../tenant-db-runner.ts";

// A second lock behind the code-level append-only rule, not a security boundary: the app role owns
// the database and can drop the trigger. It stops accidental and injected raw writes, nothing more.
const ES_GUARD_FUNCTION = "kumiko_es_append_only_guard";
const ADVISORY_LOCK_KEY = "kumiko_es_append_only_guard";

// rowOps: what the normal operation never needs. kumiko_snapshots is upserted (ON CONFLICT DO UPDATE)
// and kumiko_archived_streams is re-archived the same way, so UPDATE stays open there; their
// DELETEs and every TRUNCATE are maintenance. INSERT is never blocked.
const GUARDED_TABLES = {
  kumiko_events: "UPDATE OR DELETE",
  kumiko_snapshots: "DELETE",
  kumiko_archived_streams: "DELETE",
} as const;

export type EventStoreTableName = keyof typeof GUARDED_TABLES;

export function isEventStoreTableName(name: string): name is EventStoreTableName {
  return Object.hasOwn(GUARDED_TABLES, name);
}

export async function enableEsMaintenance(tx: unknown): Promise<void> {
  await asRawClient(tx).unsafe(`SELECT set_config('kumiko.es_maintenance', 'on', true)`);
}

// The setting is transaction-local, so it needs one transaction around the guarded statements:
// a runner that can begin gets its own, a tx handle is used as is (the setting then lasts until
// that transaction ends).
export async function withEsMaintenance<T>(
  db: AnyDb,
  fn: (runner: DbRunner) => Promise<T>,
): Promise<T> {
  const raw = asRawClient(db);
  if (hasBegin(raw)) {
    return raw.begin(async (tx) => {
      await enableEsMaintenance(tx);
      return fn(tx);
    });
  }
  if (!isDbRunner(db)) throw new Error("withEsMaintenance: expected a Bun.SQL runner or tx handle");
  await enableEsMaintenance(db);
  return fn(db);
}

function guardTriggersSql(table: EventStoreTableName): string {
  const rowOps = GUARDED_TABLES[table];
  const create = (name: string, timing: string) => `
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.${table}'::regclass AND tgname = '${name}') THEN
      CREATE TRIGGER ${name} BEFORE ${timing} ON public.${table} ${timing.includes("TRUNCATE") ? "FOR EACH STATEMENT" : "FOR EACH ROW"} EXECUTE FUNCTION public.${ES_GUARD_FUNCTION}();
    END IF;`;
  return create(`${table}_guard_rows`, rowOps) + create(`${table}_guard_truncate`, "TRUNCATE");
}

// Idempotent: the function is replaced, each trigger is created only when missing. The advisory
// lock serialises parallel boots, which would otherwise race on the catalog.
export async function ensureEventStoreAppendOnlyGuard(
  db: AnyDb,
  table: EventStoreTableName,
): Promise<void> {
  await asRawClient(db).unsafe(`
DO $guard$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('${ADVISORY_LOCK_KEY}'));
  CREATE OR REPLACE FUNCTION public.${ES_GUARD_FUNCTION}() RETURNS trigger LANGUAGE plpgsql AS $fn$
  BEGIN
    IF current_setting('kumiko.es_maintenance', true) = 'on' THEN
      IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
      IF TG_OP = 'TRUNCATE' THEN RETURN NULL; END IF;
      RETURN NEW;
    END IF;
    RAISE EXCEPTION '% on % is blocked: the event store is append-only outside the framework maintenance primitives', TG_OP, TG_TABLE_NAME
      USING HINT = 'Use the event-store primitives; a maintenance script wraps its writes in withEsMaintenance.';
  END
  $fn$;${guardTriggersSql(table)}
END
$guard$`);
}

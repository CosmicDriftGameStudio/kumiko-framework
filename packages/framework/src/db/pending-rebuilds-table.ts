import { instant, table as pgTable, sql, text } from "./dialect.ts";
import { renderTableDdl } from "./render-ddl.ts";
import { asEntityTableMeta } from "./table-introspection.ts";

// Lives in db/ because the migration runner queues rebuilds inside the migration transaction and
// migrations/ depends on db/.
export const pendingRebuildsTable = pgTable("kumiko_pending_rebuilds", {
  tableName: text("table_name").primaryKey(),
  migrationId: text("migration_id").notNull(),
  queuedAt: instant("queued_at", { precision: 3 }).notNull().default(sql`now()`),
});

export function pendingRebuildsCreateStatement(): string {
  const meta = asEntityTableMeta(pendingRebuildsTable);
  if (!meta) throw new Error("pendingRebuildsTable carries no table meta");
  const [create] = renderTableDdl(meta);
  if (create === undefined) throw new Error("pendingRebuildsTable rendered no CREATE TABLE");
  return create;
}

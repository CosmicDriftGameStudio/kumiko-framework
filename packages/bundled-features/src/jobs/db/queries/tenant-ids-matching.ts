import type { DbConnection, SchemaTable, WhereObject } from "@cosmicdrift/kumiko-framework/db";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";

// The tenants that own rows a delete is about to remove, so each can be told its list changed.
export async function tenantIdsMatching(
  db: DbConnection,
  table: SchemaTable,
  where: WhereObject,
): Promise<readonly string[]> {
  const rows = await selectMany<{ tenantId: string }>(db, table, where, {
    fields: ["tenantId"],
    distinctOn: ["tenantId"],
  });
  return rows.map((row) => row.tenantId);
}

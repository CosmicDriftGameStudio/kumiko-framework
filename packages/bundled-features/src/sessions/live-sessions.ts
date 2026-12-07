import { selectMany, type TenantDb } from "@cosmicdrift/kumiko-framework/db";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { userSessionTable } from "./schema/user-session.ts";

// Neither revoked nor expired, within the db's tenant; other features ask here instead of reading the table.
export async function liveSessionIds(
  db: TenantDb,
  sessionIds: readonly string[],
): Promise<ReadonlySet<string>> {
  if (sessionIds.length === 0) return new Set();
  const rows = await selectMany<{ id: string }>(db, userSessionTable, {
    id: { in: [...sessionIds] },
    revokedAt: null,
    expiresAt: { gt: Temporal.Now.instant() },
  });
  return new Set(rows.map((row) => row.id));
}

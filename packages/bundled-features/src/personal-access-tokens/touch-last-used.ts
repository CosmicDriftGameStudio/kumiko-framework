import { type DbRunner, type TenantDb, updateMany } from "@cosmicdrift/kumiko-framework/db";
import type { TenantId } from "@cosmicdrift/kumiko-framework/engine";
import {
  runInRowLevelSecurityScope,
  tenantRowLevelSecurityScope,
} from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import { getTemporal } from "@cosmicdrift/kumiko-framework/time";
import { apiTokenTable } from "./schema/api-token.ts";
import { PAT_LAST_USED_RESOLUTION_MS } from "./web/constants.ts";

// The condition lives in the UPDATE itself (empty, or older than the resolution), so any number of
// pods writes a busy token at most once per interval; there is no process-local state to disagree.
// The where syntax has no OR, so the two cases are two statements; the second only runs when the
// first matched nothing.
export function touchTokenLastUsed(
  db: DbRunner | TenantDb,
  args: { readonly tenantId: TenantId; readonly tokenId: string },
): Promise<void> {
  // Runs before dispatch on the enforcing pool: scope the statements to the token's tenant.
  return runInRowLevelSecurityScope(tenantRowLevelSecurityScope(args.tenantId), () =>
    touchInScope(db, args),
  );
}

async function touchInScope(
  db: DbRunner | TenantDb,
  args: { readonly tenantId: TenantId; readonly tokenId: string },
): Promise<void> {
  const now = getTemporal().Now.instant();
  const base = { id: args.tokenId, tenantId: args.tenantId };
  const first = await updateMany(
    db,
    apiTokenTable,
    { lastUsedAt: now },
    { ...base, lastUsedAt: null },
  );
  if (first.length > 0) return;
  await updateMany(
    db,
    apiTokenTable,
    { lastUsedAt: now },
    { ...base, lastUsedAt: { lt: now.subtract({ milliseconds: PAT_LAST_USED_RESOLUTION_MS }) } },
  );
}

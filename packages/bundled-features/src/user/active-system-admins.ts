import { ROLES } from "@cosmicdrift/kumiko-framework/auth";
import { type DbRunner, selectMany, type TenantDb } from "@cosmicdrift/kumiko-framework/db";
import { USER_STATUS, userTable } from "./schema/user.ts";

export async function listActiveSystemAdminIds(
  db: DbRunner | TenantDb,
): Promise<readonly string[]> {
  const rows = await selectMany<{ readonly id: string }>(
    db,
    userTable,
    { isDeleted: false, status: USER_STATUS.Active, roles: ROLES.SystemAdmin },
    { fields: ["id"], orderBy: { col: "id" } },
  );
  return rows.map((r) => r.id);
}

export async function isActiveSystemAdmin(
  db: DbRunner | TenantDb,
  userId: string,
): Promise<boolean> {
  const rows = await selectMany<{ readonly id: string }>(
    db,
    userTable,
    { id: userId, isDeleted: false, status: USER_STATUS.Active, roles: ROLES.SystemAdmin },
    { fields: ["id"], limit: 1 },
  );
  return rows.length > 0;
}

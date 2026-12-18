import { type DbConnection, selectMany, type TenantDb } from "@cosmicdrift/kumiko-framework/db";
import type { TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { parseRoles } from "@cosmicdrift/kumiko-framework/utils";
import { type DeliveryMode, isDeliveryMode } from "@cosmicdrift/kumiko-types/notification-settings";
import { tenantMembershipsTable } from "../../../tenant/index.ts";
import { resolvePoliciesForRoles } from "../../role-default.ts";
import { notificationPoliciesTable } from "../../tables.ts";

export type NotificationPolicyRow = {
  readonly category: string;
  readonly channel: string;
  readonly mode: DeliveryMode;
  readonly locked: boolean;
  readonly setByUserId: string | null;
  // Absent or empty: the default for all. Otherwise the default for people holding this role.
  readonly role?: string;
};

type StoredPolicyRow = Omit<NotificationPolicyRow, "mode"> & { readonly mode: string | null };

function toPolicyRow(row: StoredPolicyRow & { readonly role: string }): NotificationPolicyRow[] {
  return isDeliveryMode(row.mode)
    ? [
        {
          category: row.category,
          channel: row.channel,
          mode: row.mode,
          locked: row.locked,
          setByUserId: row.setByUserId,
          role: row.role,
        },
      ]
    : [];
}

// Every default of the tenant, for all and per role, as stored. Cleared ones are left out.
export async function selectAllNotificationPolicies(
  db: DbConnection | TenantDb,
  tenantId: TenantId,
): Promise<readonly NotificationPolicyRow[]> {
  const rows = await selectMany<StoredPolicyRow & { readonly role: string }>(
    db,
    notificationPoliciesTable,
    { tenantId },
  );
  return rows.flatMap(toPolicyRow);
}

// ONE read of the defaults and one of the memberships for all recipients; each person gets the
// rows already resolved for their roles, so callers keep passing them as `policies` unchanged.
export async function selectPoliciesForMembers(
  db: DbConnection | TenantDb,
  tenantId: TenantId,
  memberIds: readonly string[],
): Promise<ReadonlyMap<string, readonly NotificationPolicyRow[]>> {
  const all = await selectAllNotificationPolicies(db, tenantId);
  const wanted = new Set(memberIds);
  // Hot path: without any role default nobody's memberships matter.
  const needsRoles =
    wanted.size > 0 && all.some((row) => row.role !== undefined && row.role !== "");
  const members = needsRoles
    ? await selectMany<{ userId: string; roles: string }>(db, tenantMembershipsTable, {
        tenantId,
        userId: { in: [...wanted] },
      })
    : [];
  const rolesOf = new Map(members.map((member) => [member.userId, parseRoles(member.roles)]));
  const result = new Map<string, readonly NotificationPolicyRow[]>();
  for (const userId of wanted) {
    result.set(userId, resolvePoliciesForRoles(all, rolesOf.get(userId) ?? []));
  }
  return result;
}

export async function selectPoliciesOfMember(
  db: DbConnection | TenantDb,
  tenantId: TenantId,
  userId: string,
): Promise<readonly NotificationPolicyRow[]> {
  return (await selectPoliciesForMembers(db, tenantId, [userId])).get(userId) ?? [];
}

import { ROLES } from "@cosmicdrift/kumiko-framework/auth";
import { selectMany, type TenantDb } from "@cosmicdrift/kumiko-framework/db";
import { SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";
import { parseJsonSafe, parseRoles } from "@cosmicdrift/kumiko-framework/utils";
import { tenantMembershipsTable, tenantTable } from "../tenant/index.ts";
import { USER_STATUS, userTable } from "../user/index.ts";
import { chunksOf } from "./chunks.ts";
import { BroadcastReach, type BroadcastReachValue, BroadcastScope } from "./constants.ts";
import type { BroadcastRow } from "./tables.ts";

export const ExcludedReason = {
  inactiveTenant: "inactive-tenant",
  personDeleted: "person-deleted",
} as const;
export type ExcludedReasonValue = (typeof ExcludedReason)[keyof typeof ExcludedReason];

export type ExcludedGroup = {
  readonly tenantId: string;
  readonly reason: ExcludedReasonValue;
  readonly count: number;
};

export type AudienceRecipient = { readonly userId: string; readonly tenantId: string };

export type Audience = {
  readonly recipients: readonly AudienceRecipient[];
  readonly reachedTenantIds: readonly string[];
  readonly excluded: readonly ExcludedGroup[];
};

type TenantRow = { readonly id: string; readonly isEnabled?: unknown; readonly status?: unknown };
type MembershipRow = {
  readonly userId: string;
  readonly tenantId: string;
  readonly roles: unknown;
};
type UserRow = { readonly id: string; readonly isDeleted: boolean; readonly status: string };

export function chosenTenantIdsOf(row: Pick<BroadcastRow, "scope" | "chosenTenantIds">): string[] {
  if (row.scope !== BroadcastScope.chosen || row.chosenTenantIds === null) return [];
  const parsed = parseJsonSafe<unknown>(row.chosenTenantIds, []);
  return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string") : [];
}

function isInactive(tenant: TenantRow): boolean {
  return tenant.isEnabled === false || (tenant.status ?? "active") !== "active";
}

// Tenants closed or switched off since approval have no send job any more, so their people stay waiting.
export async function inactiveTenantIds(db: TenantDb): Promise<string[]> {
  const tenants = await selectMany<TenantRow>(db, tenantTable, {});
  return tenants
    .filter((tenant) => tenant.id !== SYSTEM_TENANT_ID && isInactive(tenant))
    .map((tenant) => tenant.id);
}

function belongsToReach(roles: unknown, reach: BroadcastReachValue): boolean {
  return reach === BroadcastReach.allMembers || parseRoles(roles).includes(ROLES.TenantAdmin);
}

async function excludedInactive(
  db: TenantDb,
  inactiveIds: readonly string[],
  reach: BroadcastReachValue,
): Promise<ExcludedGroup[]> {
  if (inactiveIds.length === 0) return [];
  const members = await selectMany<MembershipRow>(db, tenantMembershipsTable, {
    tenantId: [...inactiveIds],
  });
  const counts = new Map<string, number>();
  for (const member of members) {
    if (!belongsToReach(member.roles, reach)) continue;
    counts.set(member.tenantId, (counts.get(member.tenantId) ?? 0) + 1);
  }
  return inactiveIds.map((tenantId) => ({
    tenantId,
    reason: ExcludedReason.inactiveTenant,
    count: counts.get(tenantId) ?? 0,
  }));
}

async function pickRecipients(
  db: TenantDb,
  activeIds: readonly string[],
  reach: BroadcastReachValue,
): Promise<{ recipients: AudienceRecipient[]; deletedByTenant: Map<string, number> }> {
  const memberships = (
    await selectMany<MembershipRow>(db, tenantMembershipsTable, {
      tenantId: [...activeIds],
    })
  )
    .filter((member) => belongsToReach(member.roles, reach))
    // The preview is sliced page by page: without a total order a person could show up twice or never.
    .sort((a, b) => a.tenantId.localeCompare(b.tenantId) || a.userId.localeCompare(b.userId));
  const userIds = [...new Set(memberships.map((member) => member.userId))];
  const users: UserRow[] = [];
  for (const chunk of chunksOf(userIds)) {
    users.push(
      ...(await selectMany<UserRow>(
        db,
        userTable,
        { id: chunk },
        { fields: ["id", "isDeleted", "status"] },
      )),
    );
  }
  const live = new Set(
    users
      .filter((user) => !user.isDeleted && user.status !== USER_STATUS.Deleted)
      .map((user) => user.id),
  );
  const seen = new Set<string>();
  const recipients: AudienceRecipient[] = [];
  const deletedByTenant = new Map<string, number>();
  for (const member of memberships) {
    if (!live.has(member.userId)) {
      deletedByTenant.set(member.tenantId, (deletedByTenant.get(member.tenantId) ?? 0) + 1);
      continue;
    }
    if (seen.has(member.userId)) continue;
    seen.add(member.userId);
    recipients.push({ userId: member.userId, tenantId: member.tenantId });
  }
  return { recipients, deletedByTenant };
}

// Who a broadcast reaches right now. The send list is frozen from this at approval; before that the
// preview reads it again. The platform's own tenant is never a target. Someone in several
// tenants is counted once, in the tenant with the smallest id.
export async function resolveAudience(
  db: TenantDb,
  row: Pick<BroadcastRow, "scope" | "chosenTenantIds" | "reach">,
): Promise<Audience> {
  const chosen = chosenTenantIdsOf(row);
  if (row.scope === BroadcastScope.chosen && chosen.length === 0) {
    return { recipients: [], reachedTenantIds: [], excluded: [] };
  }
  const tenants = (
    await selectMany<TenantRow>(
      db,
      tenantTable,
      row.scope === BroadcastScope.all ? {} : { id: chosen },
    )
  ).filter((tenant) => tenant.id !== SYSTEM_TENANT_ID);
  const activeIds = tenants.filter((tenant) => !isInactive(tenant)).map((tenant) => tenant.id);
  const inactiveIds = tenants.filter(isInactive).map((tenant) => tenant.id);

  const excluded = await excludedInactive(db, inactiveIds, row.reach);
  if (activeIds.length === 0) return { recipients: [], reachedTenantIds: [], excluded };

  const { recipients, deletedByTenant } = await pickRecipients(db, activeIds, row.reach);
  for (const [tenantId, count] of deletedByTenant) {
    excluded.push({ tenantId, reason: ExcludedReason.personDeleted, count });
  }
  const reached = [...new Set(recipients.map((recipient) => recipient.tenantId))];
  return { recipients, reachedTenantIds: reached, excluded };
}

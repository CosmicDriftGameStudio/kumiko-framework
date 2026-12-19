import {
  selectMany,
  type TenantDb,
  type UncheckedSystemDb,
} from "@cosmicdrift/kumiko-framework/db";
import {
  EXT_PRINCIPAL_STATUS,
  parseTenantId,
  type Registry,
  SYSTEM_TENANT_ID,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { createDeclaredI18n } from "@cosmicdrift/kumiko-framework/i18n";
import { mapWithConcurrency, parseRoles } from "@cosmicdrift/kumiko-framework/utils";
import { isDeliveryMode, type PolicySetter } from "@cosmicdrift/kumiko-types/notification-settings";
import { decryptStoredPii, KMS_POOL_CONCURRENCY } from "../shared/index.ts";
import { activeMembershipsOf, tenantMembershipsTable } from "../tenant/index.ts";
import {
  isActiveSystemAdmin,
  isPrincipalRowBlocked,
  USER_ANONYMIZED_DISPLAY_NAME,
  USER_DELETED_DISPLAY_NAME,
  userTable,
} from "../user/index.ts";
import type { NotificationPolicyRow } from "./db/queries/policies.ts";
import { resolvePoliciesForRoles } from "./role-default.ts";
import { notificationPoliciesTable } from "./tables.ts";

export type OwnMembership = { readonly tenantId: TenantId; readonly tenantName: string };

const REMOVED_SETTER: PolicySetter = { kind: "removed" };

// The person's own memberships, from the database only, sorted by name for display.
export async function readOwnMemberships(
  systemDb: UncheckedSystemDb,
  userId: string,
): Promise<readonly OwnMembership[]> {
  const db = systemDb.acknowledgeCrossTenant(
    "lists the signed-in person's own memberships to show and write their notification settings per tenant",
  );
  const memberships = await activeMembershipsOf(db, userId, "delivery:own-memberships");
  return memberships
    .flatMap(({ tenantId: rawTenantId, tenantName }) => {
      const tenantId = parseTenantId(rawTenantId);
      return tenantId === null ? [] : [{ tenantId, tenantName: tenantName ?? tenantId }];
    })
    .sort((a, b) => a.tenantName.localeCompare(b.tenantName));
}

export function hasUserFeature(registry: Registry): boolean {
  return registry.getExtensionUsages(EXT_PRINCIPAL_STATUS).length > 0;
}

// The tenants a person receives notifications in: their memberships, plus the system tenant for an
// active SystemAdmin, who gets platform mails there without a membership row (same rule as the
// send gate in jobs.ts).
export async function readRecipientTenants(
  systemDb: UncheckedSystemDb,
  registry: Registry,
  userId: string,
  locale: string,
): Promise<readonly OwnMembership[]> {
  const memberships = await readOwnMemberships(systemDb, userId);
  if (memberships.some((membership) => membership.tenantId === SYSTEM_TENANT_ID)) {
    return memberships;
  }
  if (!hasUserFeature(registry)) return memberships;
  const db = systemDb.acknowledgeCrossTenant(
    "checks whether the signed-in person is an active SystemAdmin, who receives platform notifications in the system tenant without a membership",
  );
  if (!(await isActiveSystemAdmin(db, userId))) return memberships;
  const tenantName = createDeclaredI18n(registry).t("delivery.settings.systemTenant", locale);
  return [...memberships, { tenantId: SYSTEM_TENANT_ID, tenantName }].sort((a, b) =>
    a.tenantName.localeCompare(b.tenantName),
  );
}

type UserNameRow = {
  readonly id: unknown;
  readonly displayName?: unknown;
  readonly status: Parameters<typeof isPrincipalRowBlocked>[0]["status"];
  readonly isDeleted: boolean;
};

// Names of people for display. A person who is deleted, anonymised or unknown has no name.
export async function resolvePersonNames(
  db: TenantDb,
  userIds: readonly (string | null)[],
): Promise<ReadonlyMap<string, PolicySetter>> {
  const ids = [...new Set(userIds.filter((id): id is string => id !== null))];
  const result = new Map<string, PolicySetter>();
  if (ids.length === 0) return result;
  const users = await selectMany<UserNameRow>(db, userTable, { id: ids });
  await mapWithConcurrency(users, KMS_POOL_CONCURRENCY, async (user) => {
    if (isPrincipalRowBlocked(user) || typeof user.displayName !== "string") return;
    const displayName = await decryptStoredPii(
      user.displayName,
      "displayName",
      "delivery:policy-setter-name",
    );
    if (displayName === USER_DELETED_DISPLAY_NAME || displayName === USER_ANONYMIZED_DISPLAY_NAME) {
      return;
    }
    result.set(String(user.id), { kind: "person", displayName });
  });
  return result;
}

export function setterOf(
  names: ReadonlyMap<string, PolicySetter>,
  setByUserId: string | null,
): PolicySetter {
  return (setByUserId === null ? undefined : names.get(setByUserId)) ?? REMOVED_SETTER;
}

// The defaults that apply to one person in several tenants, in one read, grouped by tenant: where
// their role has a default of its own, that one replaces the default for all.
export async function readPoliciesByTenant(
  systemDb: UncheckedSystemDb,
  tenantIds: readonly TenantId[],
  userId: string,
): Promise<ReadonlyMap<string, readonly NotificationPolicyRow[]>> {
  return (await readPoliciesAndRolesByTenant(systemDb, tenantIds, userId)).policiesByTenant;
}

// The same membership read also yields the person's roles per tenant, so the settings page needs no second query.
export async function readPoliciesAndRolesByTenant(
  systemDb: UncheckedSystemDb,
  tenantIds: readonly TenantId[],
  userId: string,
): Promise<{
  readonly policiesByTenant: ReadonlyMap<string, readonly NotificationPolicyRow[]>;
  readonly rolesByTenant: ReadonlyMap<string, readonly string[]>;
}> {
  const db = systemDb.acknowledgeCrossTenant(
    "reads the team defaults of the signed-in person's own tenants to show where a default applies",
  );
  const [rows, memberships] = await Promise.all([
    selectMany<NotificationPolicyRow & { tenantId: string; mode: string | null; role: string }>(
      db,
      notificationPoliciesTable,
      { tenantId: [...tenantIds] },
    ),
    selectMany<{ tenantId: string; roles: string }>(db, tenantMembershipsTable, {
      userId,
      tenantId: [...tenantIds],
    }),
  ]);
  const rolesOf = new Map(
    memberships.map((membership) => [membership.tenantId, parseRoles(membership.roles)]),
  );
  const byTenant = new Map<string, NotificationPolicyRow[]>();
  for (const row of rows) {
    if (!isDeliveryMode(row.mode)) continue;
    const policy: NotificationPolicyRow = {
      category: row.category,
      channel: row.channel,
      mode: row.mode,
      locked: row.locked,
      setByUserId: row.setByUserId,
      role: row.role,
    };
    byTenant.set(row.tenantId, [...(byTenant.get(row.tenantId) ?? []), policy]);
  }
  return {
    policiesByTenant: new Map(
      [...byTenant].map(([tenantId, all]) => [
        tenantId,
        resolvePoliciesForRoles(all, rolesOf.get(tenantId) ?? []),
      ]),
    ),
    rolesByTenant: rolesOf,
  };
}

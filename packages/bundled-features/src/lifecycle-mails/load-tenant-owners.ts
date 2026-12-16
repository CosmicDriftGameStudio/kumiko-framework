import type { JobContext } from "@cosmicdrift/kumiko-framework/engine";
import { parseRoles } from "@cosmicdrift/kumiko-framework/utils";
import { tenantMembershipsTable } from "../tenant/index.ts";
import { userTable } from "../user/index.ts";

export type TenantOwner = { readonly userId: string; readonly locale: string | null };

// Members of the job's tenant holding any of the roles, once per user, with the locale their
// mails should be written in (null when the user never chose one). Members without a user row
// are left out: they have no address, so a mail to them could never settle its step.
export async function loadTenantOwners(
  ctx: Pick<JobContext, "db">,
  ownerRoles: readonly string[],
): Promise<readonly TenantOwner[]> {
  const memberships = await ctx.db.selectMany<{ userId: string; roles: unknown }>(
    tenantMembershipsTable,
    {},
  );
  const ownerIds = new Set<string>();
  for (const membership of memberships) {
    const roles = parseRoles(membership.roles);
    if (ownerRoles.some((role) => roles.includes(role))) ownerIds.add(membership.userId);
  }
  if (ownerIds.size === 0) return [];
  const users = await ctx.db
    .global(userTable)
    .selectMany<{ id: string; locale: string | null }>(
      { id: [...ownerIds] },
      { fields: ["id", "locale"] },
    );
  const localeById = new Map(users.map((user) => [user.id, user.locale]));
  return [...ownerIds]
    .filter((userId) => localeById.has(userId))
    .map((userId) => ({ userId, locale: localeById.get(userId) ?? null }));
}

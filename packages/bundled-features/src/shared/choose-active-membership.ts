import type { HandlerContext, TenantId } from "@cosmicdrift/kumiko-framework/engine";

export type MembershipCandidate = { readonly tenantId: string; readonly roles: readonly string[] };

export type ActiveMembershipChoice =
  | {
      readonly kind: "chosen";
      readonly membership: { readonly tenantId: TenantId; readonly roles: readonly string[] };
    }
  | { readonly kind: "principal-blocked" }
  | { readonly kind: "none" };

// Last-active tenant first, then the others. A blocked principal is blocked for every tenant, so
// it stops the search; a missing membership or a tearing-down tenant tries the next candidate.
export async function chooseActiveMembership(
  ctx: HandlerContext,
  userId: string,
  lastActiveTenantId: string | null | undefined,
  memberships: readonly MembershipCandidate[],
): Promise<ActiveMembershipChoice> {
  const preferred =
    lastActiveTenantId === null || lastActiveTenantId === undefined
      ? undefined
      : memberships.find((candidate) => candidate.tenantId === lastActiveTenantId);
  const candidates = preferred
    ? [preferred, ...memberships.filter((candidate) => candidate !== preferred)]
    : memberships;

  for (const candidate of candidates) {
    const active = await ctx.auth.resolveActiveMembership(userId, candidate.tenantId);
    if (active.kind === "rejected") {
      if (active.reason === "principal_blocked") return { kind: "principal-blocked" };
      continue;
    }
    return {
      kind: "chosen",
      membership: { tenantId: active.membership.tenantId, roles: active.membership.roles },
    };
  }
  return { kind: "none" };
}

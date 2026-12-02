import {
  buildSessionRoles,
  createSystemUser,
  type HandlerContext,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { parseRoles } from "@cosmicdrift/kumiko-framework/utils";
import { isPrincipalBlockedForNewAuth, UserQueries } from "../user/index.ts";

export type SessionSeed = {
  readonly userId: string;
  readonly tenantId: TenantId;
  readonly roles: readonly string[];
  readonly timezone: string | null | undefined;
  readonly locale: string | null | undefined;
};

// Re-derives what login.write.ts would have after its credential check, for the
// tenant a signed token already committed to: the token only proves an earlier
// step, not that the account is still loginable now. Null = refuse.
export async function resolveSessionSeed(
  ctx: HandlerContext,
  userId: string,
  tenantId: TenantId,
): Promise<SessionSeed | null> {
  const systemUser = createSystemUser(tenantId, ["SystemAdmin"]);
  const userRow = (await ctx.dispatch.queryAs(systemUser, UserQueries.findForAuth, {
    id: userId,
  })) as {
    roles?: string | null;
    status?: string;
    timezone?: string | null;
    locale?: string | null;
  } | null; // @cast-boundary engine-payload

  if (!userRow || isPrincipalBlockedForNewAuth(userRow.status)) return null;

  const active = await ctx.auth.resolveActiveMembership(userId, tenantId);
  if (active.kind === "rejected") return null;

  return {
    userId,
    tenantId,
    roles: buildSessionRoles(parseRoles(userRow.roles ?? null), active.membership.roles),
    timezone: userRow.timezone,
    locale: userRow.locale,
  };
}

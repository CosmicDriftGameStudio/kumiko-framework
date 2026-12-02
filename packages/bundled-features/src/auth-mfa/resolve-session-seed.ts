import {
  buildSessionRoles,
  createSystemUser,
  type HandlerContext,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { parseRoles } from "@cosmicdrift/kumiko-framework/utils";
import { isPlainObject } from "@cosmicdrift/kumiko-types/type-guards";
import { isPrincipalBlockedForNewAuth, UserQueries } from "../user/index.ts";

export type SessionSeed = {
  readonly userId: string;
  readonly tenantId: TenantId;
  readonly roles: readonly string[];
  readonly timezone: string | null | undefined;
  readonly locale: string | null | undefined;
};

type SeedRow = {
  readonly roles: string | null;
  readonly status: string | undefined;
  readonly timezone: string | null | undefined;
  readonly locale: string | null | undefined;
};

function stringOrNull(value: unknown): string | null | undefined {
  if (typeof value === "string" || value === null) return value;
  return undefined;
}

function readSeedRow(raw: unknown): SeedRow | null {
  if (!isPlainObject(raw)) return null;
  const status = raw["status"];
  return {
    roles: stringOrNull(raw["roles"]) ?? null,
    status: typeof status === "string" ? status : undefined,
    timezone: stringOrNull(raw["timezone"]),
    locale: stringOrNull(raw["locale"]),
  };
}

// Re-derives what login.write.ts would have after its credential check, for the
// tenant a signed token already committed to: the token only proves an earlier
// step, not that the account is still loginable now. Null = refuse.
export async function resolveSessionSeed(
  ctx: HandlerContext,
  userId: string,
  tenantId: TenantId,
): Promise<SessionSeed | null> {
  const systemUser = createSystemUser(tenantId, ["SystemAdmin"]);
  const userRow = readSeedRow(
    await ctx.dispatch.queryAs(systemUser, UserQueries.findForAuth, { id: userId }),
  );

  if (!userRow || isPrincipalBlockedForNewAuth(userRow.status)) return null;

  const active = await ctx.auth.resolveActiveMembership(userId, tenantId);
  if (active.kind === "rejected") return null;

  return {
    userId,
    tenantId,
    roles: buildSessionRoles(parseRoles(userRow.roles), active.membership.roles),
    timezone: userRow.timezone,
    locale: userRow.locale,
  };
}

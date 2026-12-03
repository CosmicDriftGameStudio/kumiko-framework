import { createSystemUser, type HandlerContext } from "@cosmicdrift/kumiko-framework/engine";
import type { WriteFailure } from "@cosmicdrift/kumiko-framework/errors";
import { REVOKE_ALL_SESSIONS_QN, REVOKE_PAT_TOKENS_OF_USER_QN } from "../shared/index.ts";

// Ends THIS tenant's sessions of a member. Sessions may not be mounted (registry lookup), so a
// missing handler is a no-op; a failing revoke is returned so the caller stops before it
// changes anything else. Callers that also delete or reset run it BEFORE that step: if the
// later step fails, the transaction rolls the revoked session rows back.
export async function revokeMemberSessions(
  ctx: HandlerContext,
  tenantId: string,
  userId: string,
): Promise<WriteFailure | undefined> {
  if (!ctx.registry.getWriteHandler(REVOKE_ALL_SESSIONS_QN)) return undefined;
  const revoked = await ctx.dispatch.writeAs(createSystemUser(tenantId), REVOKE_ALL_SESSIONS_QN, {
    userId,
    tenantId,
  });
  return revoked.isSuccess ? undefined : revoked;
}

// Tokens stay as live rows after a membership delete (the resolver only checks live
// membership), so a re-invite would revive them; revoked before the delete, like the sessions.
export async function revokeMemberAccessTokens(
  ctx: HandlerContext,
  tenantId: string,
  userId: string,
): Promise<WriteFailure | undefined> {
  if (!ctx.registry.getWriteHandler(REVOKE_PAT_TOKENS_OF_USER_QN)) return undefined;
  const revoked = await ctx.dispatch.writeAs(
    createSystemUser(tenantId),
    REVOKE_PAT_TOKENS_OF_USER_QN,
    { userId },
  );
  return revoked.isSuccess ? undefined : revoked;
}

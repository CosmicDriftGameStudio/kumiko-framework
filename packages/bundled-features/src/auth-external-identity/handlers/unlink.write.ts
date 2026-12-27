import {
  createSystemUser,
  defineWriteHandler,
  type HandlerContext,
  SYSTEM_TENANT_ID,
} from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import { parseAuthUserRow } from "../../auth-email-password/index.ts";
import { revokeAllUserCredentials } from "../../auth-foundation/index.ts";
import { UserQueries } from "../../user/index.ts";
import { queueAppleRevocations } from "../apple-revocation.ts";
import {
  EXTERNAL_IDENTITY_CREDENTIAL_REVOKE_REASON,
  EXTERNAL_IDENTITY_GLOBAL_ROWS_REASON,
} from "../constants.ts";
import { externalIdentityNotFound, lastSignInMethod, originalSignInRequired } from "../errors.ts";
import { externalIdentityExecutor, lockIdentitiesOfUser } from "../identities.ts";
import type { ResolvedExternalIdentityOptions } from "../options.ts";
import {
  hasProvenFreshSignIn,
  signedInIdentityId,
  staleForIdentityChange,
} from "../provider-freshness.ts";
import { externalIdentityTable } from "../schema/external-identity.ts";

async function canSignInWithout(
  ctx: HandlerContext,
  options: ResolvedExternalIdentityOptions,
  userId: string,
): Promise<boolean> {
  if (options.hasOtherSignInMethod) return options.hasOtherSignInMethod(ctx, userId);
  const me = parseAuthUserRow(
    await ctx.dispatch.queryAs(createSystemUser(SYSTEM_TENANT_ID), UserQueries.findForAuth, {
      id: userId,
    }),
  );
  return Boolean(me?.passwordHash);
}

export function createUnlinkHandler(options: ResolvedExternalIdentityOptions) {
  return defineWriteHandler({
    name: "unlink",
    systemScope: true,
    dispatchOnly: options.clientLinkHandlers === false,
    schema: z.object({ id: z.uuid() }),
    escapeHatch: { grants: ["unsafeRaw"], reason: EXTERNAL_IDENTITY_CREDENTIAL_REVOKE_REASON },
    access: {
      openToAll: {
        reason:
          "each signed-in user removes only their own identities; the lookup filters by their id",
      },
    },
    rateLimit: { per: "user+handler", limit: 20, windowSeconds: 300 },
    agent: { expose: false, risk: "high" },
    description:
      "Removes one Apple or Google sign-in from the caller's own account and signs their other sessions and access tokens out, refusing the only one of an account without another way to sign in; needs a fresh sign-in. A sign-in with one that was linked without a fresh sign-in removes only itself and ones linked that way after it.",
    handler: async (event, ctx) => {
      // A stolen session must not strip the sign-in the owner still has.
      const stale = staleForIdentityChange(event.user);
      if (stale) return stale;

      const db = ctx.systemDb.acknowledgeCrossTenant(EXTERNAL_IDENTITY_GLOBAL_ROWS_REASON);
      // Without it two parallel unlinks could each see the other identity and remove both.
      await lockIdentitiesOfUser(db, event.user.id);
      const own = await db.global(externalIdentityTable).selectMany<{
        id: string;
        appleRefreshToken: string | null;
        appleClientId: string | null;
        linkedWithoutFreshSignIn: boolean;
        insertedAt: Temporal.Instant;
      }>({ userId: event.user.id });
      const removed = own.find((row) => row.id === event.payload.id);
      if (!removed) return externalIdentityNotFound();
      if (!hasProvenFreshSignIn(event.user)) {
        // The older sign-in wins: a marked one removes itself and what was linked after it, or a
        // stolen session's own one could remove every other marked one and keep the account.
        const used = own.find((row) => row.id === signedInIdentityId(event.user));
        const isLater =
          used !== undefined &&
          (removed.id === used.id ||
            removed.insertedAt.epochMilliseconds > used.insertedAt.epochMilliseconds);
        if (!removed.linkedWithoutFreshSignIn || !isLater) return originalSignInRequired();
      }
      if (own.length === 1 && !(await canSignInWithout(ctx, options, event.user.id))) {
        return lastSignInMethod();
      }
      await queueAppleRevocations(db, [removed]);
      const result = await externalIdentityExecutor.delete(
        { id: event.payload.id },
        createSystemUser(SYSTEM_TENANT_ID),
        db,
      );
      if (!result.isSuccess) return result;

      await revokeAllUserCredentials(
        ctx.registry,
        ctx.systemDb.unsafeRaw(EXTERNAL_IDENTITY_CREDENTIAL_REVOKE_REASON),
        event.user.id,
        {
          keepSessionId: event.user.sid,
          redis: ctx.services.redis,
          afterCommit: ctx.lifecycle.afterCommit,
        },
      );
      return { isSuccess: true, data: { unlinked: true } };
    },
  });
}

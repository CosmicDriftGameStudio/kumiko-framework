import { createSystemUser, defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import {
  NotFoundError,
  UnprocessableError,
  writeFailure,
} from "@cosmicdrift/kumiko-framework/errors";
import * as z from "zod";
import { AuthHandlers } from "../../auth-email-password/index.ts";
import { decryptStoredPii, freshSignInFailure, normalizeEmail } from "../../shared/index.ts";
import { UserErrors, UserQueries } from "../../user/index.ts";
import { UserProfileErrors } from "../web/constants.ts";

// Self-only. The address receives reset links and e-mail codes, so the caller must have signed in
// within the last minutes, second factor included; a password prompt of its own would skip that
// factor and lock out users without a password. Nothing is written here: the account moves to the
// new address once the link mailed there is opened (auth-email-password confirm-email-change).
export const changeEmailWrite = defineWriteHandler({
  name: "change-email",
  schema: z.object({
    newEmail: z.email().transform(normalizeEmail),
  }),
  // Every call can mail an address the caller chose, so both the caller and the address are capped.
  rateLimit: { per: "user+handler", limit: 10, windowSeconds: 3600 },
  additionalRateLimits: [
    { per: { payloadField: "newEmail" }, limit: 10, windowSeconds: 3600, normalize: "email" },
  ],
  access: {
    openToAll: {
      reason:
        "self-service for any signed-in user, including tenant members whose only role is " +
        "TenantAdmin; the handler only touches event.user.id and requires a recent sign-in",
    },
  },
  escapeHatch: {
    grants: ["systemIdentity"],
    reason:
      "Reads the caller's own row via ctx.dispatch.queryAs(SYSTEM, user:findForAuth), checks " +
      "email uniqueness the same way, and has the confirmation link mailed via " +
      "ctx.dispatch.writeAs(SYSTEM, request-email-change), which no session may call.",
  },
  // Needs a recent interactive sign-in, which an agent cannot provide.
  agent: { expose: false },
  description:
    "Mails a confirmation link to the new address the signed-in caller entered, if they signed in within the last minutes, refusing an unchanged or already-taken address; the account keeps its current address until that link is opened.",
  handler: async (event, ctx) => {
    const stale = freshSignInFailure(event.user);
    if (stale !== null) return stale;

    // Without a confirmation mail the new address would count unproven, so there is no fallback.
    if (ctx.registry.getWriteHandler(AuthHandlers.requestEmailChange) === undefined) {
      return writeFailure(
        new UnprocessableError(UserProfileErrors.emailChangeUnavailable, {
          i18nKey: "profile.errors.emailChangeUnavailable",
        }),
      );
    }

    const systemUser = createSystemUser(event.user.tenantId);

    const me = (await ctx.dispatch.queryAs(systemUser, UserQueries.findForAuth, {
      id: event.user.id,
    })) as { id: string; email: string } | null; // @cast-boundary db-runner

    if (me === null) {
      return writeFailure(new NotFoundError("user", event.user.id));
    }

    const { newEmail } = event.payload;
    const currentEmail = await decryptStoredPii(me.email, "email", "user-profile:change-email");
    if (newEmail === normalizeEmail(currentEmail)) {
      return writeFailure(
        new UnprocessableError(UserProfileErrors.emailUnchanged, {
          i18nKey: "profile.errors.emailUnchanged",
        }),
      );
    }

    const existing = await ctx.dispatch.queryAs(systemUser, UserQueries.findForAuth, {
      email: newEmail,
    });
    if (existing !== null) {
      return writeFailure(
        new UnprocessableError(UserErrors.emailAlreadyExists, {
          i18nKey: "user.errors.emailAlreadyExists",
        }),
      );
    }

    return ctx.dispatch.writeAs(systemUser, AuthHandlers.requestEmailChange, {
      userId: me.id,
      newEmail,
    });
  },
});

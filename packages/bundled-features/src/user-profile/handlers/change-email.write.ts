import {
  createSystemUser,
  defineWriteHandler,
  SYSTEM_TENANT_ID,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  NotFoundError,
  UnprocessableError,
  writeFailure,
} from "@cosmicdrift/kumiko-framework/errors";
import * as z from "zod";
import { decryptStoredPii, freshSignInFailure } from "../../shared/index.ts";
import { UserErrors, UserHandlers, UserQueries } from "../../user/index.ts";
import { UserProfileErrors } from "../web/constants.ts";

// Self-only. The address receives reset links and e-mail codes, so the caller must have signed in
// within the last minutes, second factor included; a password prompt of its own would skip that
// factor and lock out users without a password. The write goes through user:update as system
// because `email` is field-level privileged and would be stripped from a self-update.
// emailVerified becomes false; the profile screen then requests the verification mail.
export const changeEmailWrite = defineWriteHandler({
  name: "change-email",
  schema: z.object({
    newEmail: z.email(),
  }),
  rateLimit: { per: "user+handler", limit: 5, windowSeconds: 300 },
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
      "email uniqueness the same way, and writes the new email via ctx.dispatch.writeAs(SYSTEM, " +
      "user:update) — field-access on email is privileged-only.",
  },
  // Needs a recent interactive sign-in, which an agent cannot provide.
  agent: { expose: false },
  description:
    "Replaces the signed-in caller's own email address if they signed in within the last minutes, refusing an unchanged or already-taken address and clearing the verified flag so the app can re-run email verification.",
  handler: async (event, ctx) => {
    const stale = freshSignInFailure(event.user);
    if (stale !== null) return stale;

    const systemUser = createSystemUser(event.user.tenantId);

    const me = (await ctx.dispatch.queryAs(systemUser, UserQueries.findForAuth, {
      id: event.user.id,
    })) as { id: string; email: string; version: number } | null; // @cast-boundary db-runner

    if (me === null) {
      return writeFailure(new NotFoundError("user", event.user.id));
    }

    const newEmail = event.payload.newEmail.toLowerCase();
    const currentEmail = await decryptStoredPii(me.email, "email", "user-profile:change-email");
    if (newEmail === currentEmail.toLowerCase()) {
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

    // user is systemStream: the event stream is deterministically located on SYSTEM_TENANT_ID.
    const writer = createSystemUser(SYSTEM_TENANT_ID);

    const writeRes = await ctx.dispatch.writeAs(writer, UserHandlers.update, {
      id: me.id,
      version: me.version,
      changes: { email: newEmail, emailVerified: false },
    });
    if (!writeRes.isSuccess) return writeRes;

    return { isSuccess: true, data: { kind: "email-changed", email: newEmail } };
  },
});

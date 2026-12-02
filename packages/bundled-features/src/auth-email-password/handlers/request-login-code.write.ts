import { createSystemUser, defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import { InternalError, writeFailure } from "@cosmicdrift/kumiko-framework/errors";
import { isValidIanaTimeZone } from "@cosmicdrift/kumiko-framework/time";
import * as z from "zod";
import {
  decoyRequestId,
  EMAIL_LOGIN_CODE_TTL_SECONDS,
  normalizeEmail,
  resolveHandlerMailLocale,
} from "../../shared/index.ts";
import { UserQueries } from "../../user/index.ts";
import { parseAuthUserRow } from "../auth-user-row.ts";
import { AUTH_EMAIL_PAYLOAD_RATE_LIMITS } from "../email-rate-limits.ts";
import type { AuthMailLocale } from "../email-templates.ts";
import { dispatchLoginCodeMail } from "../login-code-mail.ts";
import { loginCodeStore } from "../login-code-store.ts";
import { MAX_RETURN_PATH_LENGTH } from "../web/return-path.ts";

export type LoginCodeOptions = {
  /** App page that receives the mail link; the handler appends `?requestId=…&code=…`. Without it the mail carries only the code. */
  readonly appUrl?: string | ((locale: string) => string);
  /** Fallback mail locale when the request carries no locale signal. */
  readonly locale?: AuthMailLocale;
};

const RequestLoginCodeSchema = z.object({
  email: z.email(),
  // A bad returnTo must not void the request; the mail builder drops unsafe values.
  returnTo: z.string().max(MAX_RETURN_PATH_LENGTH).optional().catch(undefined),
});

export function createRequestLoginCodeHandler(opts: LoginCodeOptions = {}) {
  return defineWriteHandler({
    name: "request-login-code",
    schema: RequestLoginCodeSchema,
    access: { roles: ["anonymous"] },
    // Pre-auth flow: the caller has no session, so the agent can never run it for a user.
    agent: { expose: false },
    rateLimit: { per: "ip+handler", limit: 10, windowSeconds: 60 },
    additionalRateLimits: AUTH_EMAIL_PAYLOAD_RATE_LIMITS,
    escapeHatch: {
      grants: ["systemIdentity"],
      reason:
        "Anonymous requester has no session — looks up the target user by email via " +
        "ctx.dispatch.queryAs(SYSTEM, user:findForAuth) to issue and mail the sign-in code.",
    },
    description:
      "Starts the emailed sign-in code flow for an address: for an existing non-deleted account it stores a 6-digit single-use code in Redis and mails it; the answer is always a requestId of the same shape, so it never reveals whether an account exists.",
    handler: async (event, ctx) => {
      if (!ctx.services.redis) {
        return writeFailure(
          new InternalError({
            message: "request-login-code requires ctx.services.redis to store the code",
          }),
        );
      }
      const user = parseAuthUserRow(
        await ctx.dispatch.queryAs(createSystemUser(event.user.tenantId), UserQueries.findForAuth, {
          email: event.payload.email,
        }),
      );

      if (!user || user.isDeleted || !user.email) {
        // skip: uniform response, a decoy requestId verifies as expired like a lapsed code
        return { isSuccess: true, data: { requestId: decoyRequestId() } };
      }

      const issued = await loginCodeStore.issue(ctx.services.redis, user.id);
      const timeZone =
        user.timezone && isValidIanaTimeZone(user.timezone) ? user.timezone : ctx.tz.user;
      await dispatchLoginCodeMail(ctx.notify, {
        email: normalizeEmail(event.payload.email),
        code: issued.code,
        requestId: issued.requestId,
        expiresAt: issued.expiresAt.toString(),
        issuedAt: issued.expiresAt.subtract({ seconds: EMAIL_LOGIN_CODE_TTL_SECONDS }).toString(),
        timeZone,
        locale: resolveHandlerMailLocale(ctx, opts.locale) ?? "en",
        ...(opts.appUrl !== undefined && { appUrl: opts.appUrl }),
        ...(event.payload.returnTo !== undefined && { returnTo: event.payload.returnTo }),
      });
      return { isSuccess: true, data: { requestId: issued.requestId } };
    },
  });
}

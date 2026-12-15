import { generateToken } from "@cosmicdrift/kumiko-framework/api";
import {
  createSystemUser,
  defineWriteHandler,
  type HandlerContext,
} from "@cosmicdrift/kumiko-framework/engine";
import { InternalError, writeFailure } from "@cosmicdrift/kumiko-framework/errors";
import { isValidIanaTimeZone } from "@cosmicdrift/kumiko-framework/time";
import * as z from "zod";
import { normalizeEmail, resolveHandlerMailLocale } from "../../shared/index.ts";
import { AUTH_EMAIL_PAYLOAD_RATE_LIMITS } from "../email-rate-limits.ts";
import { storeLoginLink } from "../login-link-store.ts";
import { dispatchMagicLinkMail } from "../magic-link-mail.ts";
import { AuthMailNotificationTypes } from "../mail-notifications.ts";
import { AUTH_LOGIN_LINK_DEFAULT_TTL_MINUTES } from "../web/constants.ts";
import type { LoginLinkOptions } from "./issue-login-link.write.ts";
import { gateEnforceAccountStatus } from "./login.write.ts";
import { findAuthUser } from "./token-request-handler.ts";

// A link that anyone can ask for is short-lived; the long one is for links an app hands out itself.
const REQUESTED_LOGIN_LINK_MAX_MINUTES = 60;

const RequestLoginLinkSchema = z.object({
  email: z.email(),
});

// Reachable through POST /api/write, so it carries neither the token nor the address.
export type RequestLoginLinkData = { readonly kind: "login-link-requested" };

function recipientTimeZone(ctx: HandlerContext, timezone: string | null | undefined): string {
  return timezone && isValidIanaTimeZone(timezone) ? timezone : ctx.tz.user;
}

export function createRequestLoginLinkHandler(opts: LoginLinkOptions) {
  const ttlMinutes = Math.min(
    opts.tokenTtlMinutes ?? AUTH_LOGIN_LINK_DEFAULT_TTL_MINUTES,
    REQUESTED_LOGIN_LINK_MAX_MINUTES,
  );
  const ttlSeconds = ttlMinutes * 60;

  return defineWriteHandler<
    "request-login-link",
    typeof RequestLoginLinkSchema,
    RequestLoginLinkData
  >({
    name: "request-login-link",
    schema: RequestLoginLinkSchema,
    access: { roles: ["anonymous"] },
    // Pre-auth flow: the caller has no session, so the agent can never run it for a user.
    agent: { expose: false },
    rateLimit: { per: "ip+handler", limit: 10, windowSeconds: 60 },
    additionalRateLimits: AUTH_EMAIL_PAYLOAD_RATE_LIMITS,
    escapeHatch: {
      grants: ["systemIdentity"],
      reason:
        "Anonymous requester has no session — looks up the target user by email via " +
        "ctx.dispatch.queryAs(SYSTEM, user:findForAuth) to issue and mail the sign-in link.",
    },
    description:
      "Mails a fresh one-time sign-in link to an address that belongs to an active account; the answer is the same for every address, so it never reveals whether an account exists.",
    handler: async (event, ctx) => {
      if (!ctx.services.redis) {
        return writeFailure(
          new InternalError({ message: "request-login-link requires ctx.services.redis" }),
        );
      }
      const data: RequestLoginLinkData = { kind: "login-link-requested" };
      const user = await findAuthUser(ctx, createSystemUser(event.user.tenantId), {
        email: event.payload.email,
      });
      if (!user || user.isDeleted || !user.email || !gateEnforceAccountStatus(user).ok) {
        return { isSuccess: true, data };
      }

      const token = generateToken();
      const issuedAt = ctx.tz.now();
      const expiresAt = issuedAt.add({ seconds: ttlSeconds });
      await storeLoginLink(ctx.services.redis, {
        token,
        grant: { userId: user.id, source: "mailed", expiresAtMs: expiresAt.epochMilliseconds },
        ttlSeconds,
      });

      await dispatchMagicLinkMail(
        ctx.notify,
        {
          handlerName: "request-login-link",
          notificationType: AuthMailNotificationTypes.loginLink,
        },
        {
          email: normalizeEmail(event.payload.email),
          appUrl: opts.appUrl,
          token,
          expiresAt: expiresAt.toString(),
          issuedAt: issuedAt.toString(),
          timeZone: recipientTimeZone(ctx, user.timezone),
          ...(opts.appName !== undefined && { appName: opts.appName }),
          locale: resolveHandlerMailLocale(ctx, opts.locale),
          ...(opts.landingPath !== undefined && { returnTo: opts.landingPath }),
        },
      );
      return { isSuccess: true, data };
    },
  });
}

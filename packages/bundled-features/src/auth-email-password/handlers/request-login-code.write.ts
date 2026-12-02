import {
  createSystemUser,
  defineWriteHandler,
  type HandlerContext,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  InternalError,
  isKumikoError,
  type WriteFailure,
  writeFailure,
} from "@cosmicdrift/kumiko-framework/errors";
import { normalizePayloadBucketValue } from "@cosmicdrift/kumiko-framework/pipeline";
import { isValidIanaTimeZone } from "@cosmicdrift/kumiko-framework/time";
import type { Redis } from "ioredis";
import * as z from "zod";
import {
  EMAIL_LOGIN_CODE_TTL_SECONDS,
  isKnownLoginIp,
  LOGIN_CODE_DECOY_SUBJECT,
  normalizeEmail,
  resolveHandlerMailLocale,
} from "../../shared/index.ts";
import {
  AUTH_EMAIL_ADDRESS_HOURLY_RATE_LIMIT,
  AUTH_EMAIL_ADDRESS_IP_RATE_LIMIT,
} from "../email-rate-limits.ts";
import type { AuthMailLocale } from "../email-templates.ts";
import { dispatchLoginCodeMail } from "../login-code-mail.ts";
import { loginCodeStore } from "../login-code-store.ts";
import { MAX_RETURN_PATH_LENGTH } from "../web/return-path.ts";
import { findAuthUser } from "./token-request-handler.ts";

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

async function enforceAddressCeilingUnlessKnownIp(
  ctx: HandlerContext,
  redis: Redis,
  subject: string,
  email: string,
): Promise<WriteFailure | null> {
  // The lookup also runs for the decoy subject, so a registered and an unknown address cost alike.
  if (await isKnownLoginIp(redis, subject)) return null;
  const { rateLimit } = ctx.services;
  if (!rateLimit || !ctx.rateLimitDigest) {
    throw new InternalError({
      message: "request-login-code needs a rate limiter and digest for the address ceiling",
    });
  }
  const { limit, windowSeconds, normalize } = AUTH_EMAIL_ADDRESS_HOURLY_RATE_LIMIT;
  try {
    await rateLimit.enforce(
      `login-code-address:${ctx.rateLimitDigest(normalizePayloadBucketValue(email, normalize))}`,
      { limit, windowSeconds },
    );
  } catch (error) {
    if (isKumikoError(error)) return writeFailure(error);
    throw error;
  }
  return null;
}

export function createRequestLoginCodeHandler(opts: LoginCodeOptions = {}) {
  return defineWriteHandler({
    name: "request-login-code",
    schema: RequestLoginCodeSchema,
    access: { roles: ["anonymous"] },
    // Pre-auth flow: the caller has no session, so the agent can never run it for a user.
    agent: { expose: false },
    rateLimit: { per: "ip+handler", limit: 10, windowSeconds: 60 },
    // The all-callers address bucket is counted in the handler: an IP that already signed in to the
    // account does not draw from it, so strangers spreading requests cannot lock the owner out.
    additionalRateLimits: [AUTH_EMAIL_ADDRESS_IP_RATE_LIMIT],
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
      const user = await findAuthUser(ctx, createSystemUser(event.user.tenantId), {
        email: event.payload.email,
      });

      const subject = user && !user.isDeleted && user.email ? user.id : LOGIN_CODE_DECOY_SUBJECT;
      const limited = await enforceAddressCeilingUnlessKnownIp(
        ctx,
        ctx.services.redis,
        subject,
        event.payload.email,
      );
      if (limited) return limited;

      if (!user || user.isDeleted || !user.email) {
        // Same Redis work as a real request, so the two answers cost alike; only the mail is left
        // out. What still differs is the mail job of a real request, the same accepted gap as
        // password-reset (decisions.md).
        const decoy = await loginCodeStore.issue(ctx.services.redis, LOGIN_CODE_DECOY_SUBJECT);
        return { isSuccess: true, data: { requestId: decoy.requestId } };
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

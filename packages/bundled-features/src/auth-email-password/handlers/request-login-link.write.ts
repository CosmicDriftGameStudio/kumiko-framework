import { generateToken } from "@cosmicdrift/kumiko-framework/api";
import {
  createSystemUser,
  defineWriteHandler,
  type EventDef,
  emitEvent,
  type HandlerContext,
  SYSTEM_TENANT_ID,
} from "@cosmicdrift/kumiko-framework/engine";
import { InternalError, writeFailure } from "@cosmicdrift/kumiko-framework/errors";
import { generateId, LOGIN_LINK_SOURCE_PATTERN } from "@cosmicdrift/kumiko-framework/utils";
import type { PayloadRateLimitOption } from "@cosmicdrift/kumiko-types/handlers";
import type { Redis } from "ioredis";
import * as z from "zod";
import {
  decryptStoredUserEmail,
  normalizeEmail,
  peekLoginLink,
  recipientDigestOf,
  recipientTimeZone,
  resolveHandlerMailLocale,
  storeLoginLink,
} from "../../shared/index.ts";
import type { AuthUserRow } from "../auth-user-row.ts";
import {
  AUTH_EMAIL_ADDRESS_HOURLY_MAX_REQUESTS,
  AUTH_EMAIL_ADDRESS_HOURLY_WINDOW_SECONDS,
  AUTH_EMAIL_PAYLOAD_RATE_LIMITS,
  AUTH_EMAIL_RATE_LIMIT_MAX_REQUESTS,
  AUTH_EMAIL_RATE_LIMIT_WINDOW_SECONDS,
} from "../email-rate-limits.ts";
import {
  LOGIN_LINK_REQUESTED_AGGREGATE_TYPE,
  type LoginLinkRequestedPayload,
} from "../login-link-requested-event.ts";
import { dispatchMagicLinkMail } from "../magic-link-mail.ts";
import { AuthMailNotificationTypes } from "../mail-notifications.ts";
import { AUTH_LOGIN_LINK_DEFAULT_TTL_MINUTES } from "../web/constants.ts";
import type { LoginLinkOptions } from "./issue-login-link.write.ts";
import { gateEnforceAccountStatus } from "./login.write.ts";
import { isLinkRevoked, usableLinkOwner } from "./login-with-link.write.ts";
import { findAuthUser } from "./token-request-handler.ts";

// A link that anyone can ask for is short-lived; the long one is for links an app hands out itself.
const REQUESTED_LOGIN_LINK_MAX_MINUTES = 60;

// Either the address, or the token of a dead link: the second asks for a new link to the address
// that link belonged to, so a visitor on an expired link types nothing.
const RequestLoginLinkSchema = z.object({
  email: z.email().optional(),
  token: z.string().min(1).max(512).optional(),
  // A bad label must not stop the mail, it is only left out of the event.
  source: z.string().regex(LOGIN_LINK_SOURCE_PATTERN).optional().catch(undefined),
});

// The token buckets mirror the address ones: one caller cannot hammer a link, and the loose
// all-callers ceiling only stops mail bombing.
const TOKEN_PAYLOAD_RATE_LIMITS: readonly PayloadRateLimitOption[] = [
  {
    per: { payloadField: "token" },
    scope: "ip",
    limit: AUTH_EMAIL_RATE_LIMIT_MAX_REQUESTS,
    windowSeconds: AUTH_EMAIL_RATE_LIMIT_WINDOW_SECONDS,
  },
  {
    per: { payloadField: "token" },
    limit: AUTH_EMAIL_ADDRESS_HOURLY_MAX_REQUESTS,
    windowSeconds: AUTH_EMAIL_ADDRESS_HOURLY_WINDOW_SECONDS,
  },
];

// Reachable through POST /api/write, so it carries neither the token nor the address.
export type RequestLoginLinkData = { readonly kind: "login-link-requested" };

export function createRequestLoginLinkHandler(
  opts: LoginLinkOptions,
  requestedEvent: EventDef<LoginLinkRequestedPayload>,
) {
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
    additionalRateLimits: [...AUTH_EMAIL_PAYLOAD_RATE_LIMITS, ...TOKEN_PAYLOAD_RATE_LIMITS],
    escapeHatch: {
      grants: ["systemIdentity"],
      reason:
        "Anonymous requester has no session — looks up the target user by email via " +
        "ctx.dispatch.queryAs(SYSTEM, user:findForAuth) to issue and mail the sign-in link.",
    },
    description:
      "Mails a fresh one-time sign-in link to an address that belongs to an active account, or, given the token of a used or expired link, to the address that link belonged to; the answer is the same for every address and token, so it never reveals whether an account exists.",
    handler: async (event, ctx) => {
      if (!ctx.services.redis) {
        return writeFailure(
          new InternalError({ message: "request-login-link requires ctx.services.redis" }),
        );
      }
      const data: RequestLoginLinkData = { kind: "login-link-requested" };
      const { email, token, source } = event.payload;
      const systemUser = createSystemUser(event.user.tenantId);

      if (email === undefined) {
        // skip: neither field sent, nothing to answer for
        if (token === undefined) return { isSuccess: true, data };
        const address = await addressBehindDeadLink(ctx, ctx.services.redis, token);
        if (
          address !== null &&
          (await withinAccountMailBudget(ctx.services.redis, address.user.id))
        ) {
          await recordLoginLinkRequested(ctx, requestedEvent, address.user.id, source);
          await mailFreshLink({
            ctx,
            redis: ctx.services.redis,
            opts,
            user: address.user,
            email: address.email,
            ttlSeconds,
          });
        }
        return { isSuccess: true, data };
      }

      const user = await findAuthUser(ctx, systemUser, { email });
      if (!user || user.isDeleted || !user.email || !gateEnforceAccountStatus(user).ok) {
        return { isSuccess: true, data };
      }
      await recordLoginLinkRequested(ctx, requestedEvent, user.id, source);
      await mailFreshLink({
        ctx,
        redis: ctx.services.redis,
        opts,
        user,
        email: normalizeEmail(email),
        ttlSeconds,
      });
      return { isSuccess: true, data };
    },
  });
}

// The token buckets key on the token, so several old tokens of one account would each get their
// own allowance. This counts the mails per account, like the address bucket of an email request.
// One script, so a dropped connection cannot leave the counter without a TTL; a counter that
// already has none (left by an older INCR-then-EXPIRE) gets one on the next request.
const INCREMENT_WITH_TTL = `
local count = redis.call("INCR", KEYS[1])
if count == 1 or redis.call("TTL", KEYS[1]) < 0 then
  redis.call("EXPIRE", KEYS[1], ARGV[1])
end
return count
`;

export async function withinAccountMailBudget(redis: Redis, userId: string): Promise<boolean> {
  const key = `login-link:token-requests:${userId}`;
  const count = await redis.eval(
    INCREMENT_WITH_TTL,
    1,
    key,
    AUTH_EMAIL_ADDRESS_HOURLY_WINDOW_SECONDS,
  );
  return typeof count === "number" && count <= AUTH_EMAIL_ADDRESS_HOURLY_MAX_REQUESTS;
}

// Resolves a token to the mailbox its link belonged to. Every refusal is the same null: unknown
// token, account no longer active, a mailed link whose address has since changed (as at redemption),
// and credentials revoked after the link was issued.
async function addressBehindDeadLink(
  ctx: HandlerContext,
  redis: Redis,
  token: string,
): Promise<{ readonly user: AuthUserRow; readonly email: string } | null> {
  const peeked = await peekLoginLink(redis, token, ctx.tz.now().epochMilliseconds);
  if (peeked.state === "unknown") return null;
  const { grant } = peeked;
  const user = await usableLinkOwner(
    await findAuthUser(ctx, createSystemUser(SYSTEM_TENANT_ID), { id: grant.userId }),
    grant,
  );
  if (!user?.email) return null;
  if (await isLinkRevoked(redis, grant)) return null;
  const email = await decryptStoredUserEmail(user.email, "request-login-link");
  return email === null ? null : { user, email: normalizeEmail(email) };
}

// Runs before the link is stored and mailed: a failed append must not leave a mail behind.
async function recordLoginLinkRequested(
  ctx: HandlerContext,
  requestedEvent: EventDef<LoginLinkRequestedPayload>,
  userId: string,
  source: string | undefined,
): Promise<void> {
  await emitEvent(ctx, requestedEvent, {
    aggregateId: generateId(),
    aggregateType: LOGIN_LINK_REQUESTED_AGGREGATE_TYPE,
    payload: { userId, ...(source !== undefined && { source }) },
    expectedVersion: 0,
  });
}

async function mailFreshLink(args: {
  readonly ctx: HandlerContext;
  readonly redis: Redis;
  readonly opts: LoginLinkOptions;
  readonly user: AuthUserRow;
  readonly email: string;
  readonly ttlSeconds: number;
}): Promise<void> {
  const { ctx, redis, opts, user, email, ttlSeconds } = args;
  const token = generateToken();
  const issuedAt = ctx.tz.now();
  const expiresAt = issuedAt.add({ seconds: ttlSeconds });
  await storeLoginLink(redis, {
    token,
    grant: {
      userId: user.id,
      source: "mailed",
      expiresAtMs: expiresAt.epochMilliseconds,
      issuedAtMs: Date.now(),
      recipientDigest: recipientDigestOf(email),
    },
    ttlSeconds,
  });

  await dispatchMagicLinkMail(
    ctx.notify,
    {
      handlerName: "request-login-link",
      notificationType: AuthMailNotificationTypes.loginLink,
    },
    {
      email,
      appUrl: opts.appUrl,
      token,
      expiresAt: expiresAt.toString(),
      issuedAt: issuedAt.toString(),
      timeZone: recipientTimeZone(user, ctx.tz.user),
      ...(opts.appName !== undefined && { appName: opts.appName }),
      locale: resolveHandlerMailLocale(ctx, opts.locale),
      ...(opts.landingPath !== undefined && { returnTo: opts.landingPath }),
    },
  );
}

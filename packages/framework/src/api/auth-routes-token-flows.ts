import type { Context, Hono } from "hono";
import * as z from "zod";
import { createAnonymousUser, createSystemUser } from "../engine/system-user.ts";
import { SYSTEM_TENANT_ID } from "../engine/types/index.ts";
import { toKumikoError } from "../errors/to-kumiko-error.ts";
import { toClientWriteErrorInfo, toWriteErrorInfo } from "../errors/write-error-info.ts";
import type { Dispatcher } from "../pipeline/dispatcher.ts";
import { Routes } from "./api-constants.ts";
import { identifyOptionalSession } from "./auth-middleware.ts";
import { inMemoryLoginRateLimiterFallback } from "./auth-rate-limiters.ts";
import type { AuthRouteContext } from "./auth-routes-context.ts";
import { LoginLinkRequestBody, registerTokenRequestRoute } from "./auth-routes-shared.ts";
import { toContentfulStatus } from "./contentful-status.ts";

const ResetPasswordBody = z.object({
  token: z.string().min(1),
  newPassword: z.string().min(8).max(200),
});

const VerifyEmailBody = z.object({
  token: z.string().min(1),
});

function registerTokenConfirmRoute(opts: {
  api: Hono;
  dispatcher: Dispatcher;
  path: string;
  confirmHandler: string;
  // Endpoint-specific body shape (reset has `newPassword`, verify doesn't).
  schema: typeof ResetPasswordBody | typeof VerifyEmailBody;
}): void {
  opts.api.post(opts.path, async (c) => {
    const raw = await c.req.json().catch(() => null);
    const parsed = opts.schema.safeParse(raw);
    if (!parsed.success) {
      return c.json({ isSuccess: false, error: "invalid_body" }, 400);
    }
    const result = await opts.dispatcher.write(
      opts.confirmHandler,
      parsed.data,
      createAnonymousUser(SYSTEM_TENANT_ID),
    );
    if (!result.isSuccess) {
      const status = toContentfulStatus(result.error.httpStatus);
      return c.json({ isSuccess: false, error: toClientWriteErrorInfo(result.error) }, status);
    }
    return c.json({ isSuccess: true });
  });
}

export function registerPasswordResetRoutes(ctx: AuthRouteContext): void {
  const { api, dispatcher, config } = ctx;
  // POST /auth/request-password-reset + /auth/reset-password — public.
  // Silent-success on request (no enumeration), typed failure on confirm.
  // Rate-limit covered via config.rateLimit.auth (Sprint G.5 L2, /auth/*).
  if (config.passwordReset) {
    const pr = config.passwordReset;
    registerTokenRequestRoute({
      api,
      dispatcher,
      path: Routes.authRequestPasswordReset,
      requestHandler: pr.requestHandler,
    });
    registerTokenConfirmRoute({
      api,
      dispatcher,
      path: Routes.authResetPassword,
      confirmHandler: pr.confirmHandler,
      schema: ResetPasswordBody,
    });
  }
}

const LinkInfoBody = z.object({ token: z.string().min(1).max(512) });

// A link page asks what the link in its URL is, without using it. The route dispatches the
// system-only query itself, so the page needs no session and no anonymous query access; the
// 256-bit token is the only key.
function registerLinkInfoRoute(
  { api, dispatcher, config, getRateLimitClientKey }: AuthRouteContext,
  route: {
    path: string;
    infoHandler: string;
    bucket: string;
    sessionPayload?: (c: Context) => Promise<Record<string, string>>;
  },
): void {
  // Dispatched as SYSTEM, which skips the handler's own rate limit, so the route bounds probing
  // by IP itself (same limiter and bucketing as login-with-code).
  const rateLimiter =
    config.loginRateLimit === null
      ? null
      : (config.loginRateLimit ?? inMemoryLoginRateLimiterFallback());
  api.post(route.path, async (c) => {
    const parsed = LinkInfoBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ isSuccess: false, error: "invalid_body" }, 400);
    if (rateLimiter && !(await rateLimiter.check(`${getRateLimitClientKey(c)}|${route.bucket}`))) {
      return c.json({ isSuccess: false, error: "rate_limited" }, 429);
    }
    const sessionPayload = await route.sessionPayload?.(c);
    try {
      const data = await dispatcher.query(
        route.infoHandler,
        { ...parsed.data, ...sessionPayload },
        createSystemUser(SYSTEM_TENANT_ID),
      );
      return c.json({ isSuccess: true, data });
    } catch (e) {
      const err = toKumikoError(e);
      return c.json(
        { isSuccess: false, error: toClientWriteErrorInfo(toWriteErrorInfo(err)) },
        toContentfulStatus(err.httpStatus),
      );
    }
  });
}

export function registerSignupLinkInfoRoute(ctx: AuthRouteContext): void {
  const infoHandler = ctx.config.signup?.infoHandler;
  if (!infoHandler) return;
  registerLinkInfoRoute(ctx, {
    path: Routes.authSignupLinkInfo,
    infoHandler,
    bucket: "signup-link-info",
  });
}

export function registerLoginLinkRoutes(ctx: AuthRouteContext): void {
  const { api, dispatcher, jwt, config } = ctx;
  // POST /auth/request-login-link — public, silent-success like the other token requests.
  if (config.loginLink) {
    registerTokenRequestRoute({
      api,
      dispatcher,
      path: Routes.authRequestLoginLink,
      requestHandler: config.loginLink.requestHandler,
      schema: LoginLinkRequestBody,
    });
  }
  if (config.loginLink?.infoHandler) {
    registerLinkInfoRoute(ctx, {
      path: Routes.authLoginLinkInfo,
      infoHandler: config.loginLink.infoHandler,
      bucket: "login-link-info",
      // From the verified token only: the body schema strips a client-sent value.
      sessionPayload: async (c): Promise<Record<string, string>> => {
        const signedInUserId = await identifyOptionalSession(c, jwt);
        return signedInUserId === undefined ? {} : { signedInUserId };
      },
    });
  }
}

export function registerEmailVerificationRoutes(ctx: AuthRouteContext): void {
  const { api, dispatcher, config } = ctx;
  // Email-verification mirrors password-reset.
  if (config.emailVerification) {
    const ev = config.emailVerification;
    registerTokenRequestRoute({
      api,
      dispatcher,
      path: Routes.authRequestEmailVerification,
      requestHandler: ev.requestHandler,
    });
    registerTokenConfirmRoute({
      api,
      dispatcher,
      path: Routes.authVerifyEmail,
      confirmHandler: ev.confirmHandler,
      schema: VerifyEmailBody,
    });
  }
}

export function registerAccountUnlockRoutes(ctx: AuthRouteContext): void {
  const { api, dispatcher, config } = ctx;
  // Account-unlock mirrors email-verification (token-only confirm body) —
  // clears the Redis lockout state instead of an entity field, see
  // confirm-account-unlock.write.ts.
  if (config.accountUnlock) {
    const au = config.accountUnlock;
    registerTokenRequestRoute({
      api,
      dispatcher,
      path: Routes.authRequestAccountUnlock,
      requestHandler: au.requestHandler,
    });
    registerTokenConfirmRoute({
      api,
      dispatcher,
      path: Routes.authConfirmAccountUnlock,
      confirmHandler: au.confirmHandler,
      schema: VerifyEmailBody,
    });
  }
}

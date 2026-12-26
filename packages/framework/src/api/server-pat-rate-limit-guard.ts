import type { MiddlewareHandler } from "hono";
import { getUser } from "./auth-middleware.ts";
import type { LoginRateLimiter } from "./auth-routes.ts";
import {
  notifyPatRejected,
  PAT_RATE_LIMITED_CODE,
  type PatRejectedHook,
} from "./pat-auth-reject.ts";

// Must run after the auth guard so getUser(c) carries the PAT.
export function buildPatRateLimitGuard(
  patRateLimiter: LoginRateLimiter,
  onPatRejected?: PatRejectedHook,
): MiddlewareHandler {
  return async (c, next) => {
    const user = getUser(c);
    const pat = user?.pat;
    if (!user || !pat) return next();
    // Only `reserve` knows the window; a limiter without it answers without `Retry-After`.
    const reservation = await patRateLimiter.reserve?.(pat.tokenId);
    const allowed = reservation?.allowed ?? (await patRateLimiter.check(pat.tokenId));
    if (!allowed) {
      await notifyPatRejected(onPatRejected, user, "rate_limit");
      if (reservation?.retryAfterSeconds !== undefined) {
        c.header("Retry-After", String(reservation.retryAfterSeconds));
      }
      return c.json(
        {
          error: {
            code: PAT_RATE_LIMITED_CODE,
            httpStatus: 429,
            message: "personal access token rate limit exceeded",
            i18nKey: "auth.errors.patRateLimited",
          },
        },
        429,
      );
    }
    return next();
  };
}

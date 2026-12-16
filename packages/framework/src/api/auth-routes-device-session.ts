import type { Context } from "hono";
import * as z from "zod";
import { FrameworkReasons } from "../errors/reasons.ts";
import { createFallbackLogger } from "../logging/utils.ts";
import { assertUnreachable } from "../utils/assert.ts";
import { Routes } from "./api-constants.ts";
import { getAuthTransport, getUser, resolveTenantTeardownStatus } from "./auth-middleware.ts";
import { inMemoryLoginRateLimiterFallback } from "./auth-rate-limiters.ts";
import type { AuthRouteContext } from "./auth-routes-context.ts";

const log = createFallbackLogger("device-session");

export const DEVICE_SESSION_INVALID = "device_session_invalid";
export const DEVICE_SECRET_EXISTS = "device_secret_exists";

// The sid reaches a uuid column: anything else has to end as 401 here, not as a
// database error. A device secret is two parts of 43 base64url chars.
const RenewBody = z.object({
  sessionId: z.guid(),
  deviceSecret: z.string().min(1).max(128),
});

function invalidDeviceSession(c: Context): Response {
  return c.json({ isSuccess: false, error: DEVICE_SESSION_INVALID }, 401);
}

export function registerDeviceSessionRoutes(ctx: AuthRouteContext): void {
  const { api, dispatcher, jwt, config, getRateLimitClientKey } = ctx;
  const { deviceSecretIssuer, sessionRenewer } = config;
  if (!deviceSecretIssuer || !sessionRenewer) return;

  const loginLimiter =
    config.loginRateLimit === null
      ? null
      : (config.loginRateLimit ?? inMemoryLoginRateLimiterFallback());
  const rateLimiter =
    config.sessionRenewRateLimit === undefined ? loginLimiter : config.sessionRenewRateLimit;

  // Bearer only: the secret is for a native client's keychain. A browser
  // session (cookie) handing a long-lived secret to page JS would turn any XSS
  // into a 30-day credential.
  api.post(Routes.authSessionDevice, async (c) => {
    if (getAuthTransport(c) !== "bearer") {
      return c.json({ isSuccess: false, error: "bearer_transport_required" }, 403);
    }
    const user = getUser(c);
    if (!user.sid) {
      return c.json({ isSuccess: false, error: "session_required" }, 403);
    }
    const result = await deviceSecretIssuer(user);
    switch (result.kind) {
      case "issued":
        return c.json({
          isSuccess: true,
          deviceSecret: result.deviceSecret,
          expiresAt: result.expiresAt,
        });
      case "exists":
        return c.json({ isSuccess: false, error: DEVICE_SECRET_EXISTS }, 409);
      case "not_fresh":
        return c.json({ isSuccess: false, error: FrameworkReasons.freshSignInRequired }, 422);
      case "session_not_live":
        return c.json({ isSuccess: false, error: DEVICE_SESSION_INVALID }, 401);
      default:
        return assertUnreachable(result, "DeviceSecretIssueResult");
    }
  });

  // Public: the device secret IS the credential. No cookies are set, so a
  // foreign page posting here gains nothing (no login CSRF).
  api.post(Routes.authSessionRenew, async (c) => {
    const parsed = RenewBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return invalidDeviceSession(c);

    const rateLimitKey = `${getRateLimitClientKey(c)}|session-renew`;
    let refundSlot: (() => Promise<void>) | undefined;
    if (rateLimiter) {
      const { reserve, refund } = rateLimiter;
      if (reserve && refund) {
        const reservation = await reserve.call(rateLimiter, rateLimitKey);
        if (!reservation.allowed) {
          return c.json({ isSuccess: false, error: "rate_limited" }, 429);
        }
        refundSlot = () => refund.call(rateLimiter, rateLimitKey, reservation.window);
      } else if (!(await rateLimiter.check(rateLimitKey))) {
        return c.json({ isSuccess: false, error: "rate_limited" }, 429);
      }
    }

    const renewed = await sessionRenewer(parsed.data);
    if (renewed.kind === "invalid") return invalidDeviceSession(c);

    const { session } = renewed;
    // Same gate the auth middleware applies to every request, so a renewal
    // cannot outlive a tenant teardown. The store already rotated the secret;
    // that is harmless because the session cannot be used anyway.
    if (
      (await resolveTenantTeardownStatus(session.tenantId, config.resolveTenantLifecycleStatus)) !==
      undefined
    ) {
      return invalidDeviceSession(c);
    }

    const claims = await dispatcher.resolveAuthClaims(session);
    const token = await jwt.sign(Object.keys(claims).length > 0 ? { ...session, claims } : session);

    // Refund, not reset: same reasoning as session-exchange (per-IP bucket).
    try {
      await refundSlot?.();
    } catch (error) {
      log.warn("session-renew rate-limit refund failed; slot stays counted", { error });
    }

    return c.json({
      isSuccess: true,
      token,
      deviceSecret: renewed.deviceSecret,
      user: { id: session.id, tenantId: session.tenantId, roles: session.roles },
    });
  });
}

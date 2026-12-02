import * as z from "zod";
import { createAnonymousUser } from "../engine/system-user.ts";
import { SYSTEM_TENANT_ID } from "../engine/types/index.ts";
import { Routes } from "./api-constants.ts";
import { inMemoryLoginRateLimiterFallback } from "./auth-rate-limiters.ts";
import type { AuthRouteContext } from "./auth-routes-context.ts";
import { type LoginOutcome, loginOutcomeResponse } from "./auth-routes-login.ts";
import { handlerFailureResponse } from "./auth-routes-shared.ts";

const PasskeyLoginVerifyBody = z.object({
  challengeId: z.string().min(1).max(100),
  // The handler validates the WebAuthn assertion itself; the route only checks it is an object.
  response: z.record(z.string(), z.unknown()),
});

// POST /auth/passkey/login-options + /auth/passkey/login-verify — public, mounted when the
// passkey feature registered both handlers. The verify handler needs user verification, so its
// outcome is a session without a further MFA step; it still leaves through loginOutcomeResponse.
export function registerPasskeyRoutes(ctx: AuthRouteContext): void {
  const { api, dispatcher, config, getClientIp } = ctx;
  const passkey = config.passkey;
  if (!passkey) return;
  const statusMap = config.loginErrorStatusMap ?? {};
  const rateLimiter =
    config.loginRateLimit === null
      ? null
      : (config.loginRateLimit ?? inMemoryLoginRateLimiterFallback());

  api.post(Routes.authPasskeyLoginOptions, async (c) => {
    const result = await dispatcher.write(
      passkey.optionsHandler,
      {},
      createAnonymousUser(SYSTEM_TENANT_ID),
    );
    if (!result.isSuccess) return handlerFailureResponse(c, result.error, statusMap);
    // @cast-boundary engine-payload — { challengeId, options } built by the passkey login-options handler
    return c.json({
      isSuccess: true,
      ...(result.data as { challengeId: string; options: unknown }),
    });
  });

  api.post(Routes.authPasskeyLoginVerify, async (c) => {
    const parsed = PasskeyLoginVerifyBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ isSuccess: false, error: "invalid_body" }, 400);

    const rateLimitKey = `${getClientIp(c)}|passkey-login-verify`;
    if (rateLimiter && !(await rateLimiter.check(rateLimitKey))) {
      return c.json({ isSuccess: false, error: "rate_limited" }, 429);
    }

    const result = await dispatcher.write(
      passkey.verifyHandler,
      parsed.data,
      createAnonymousUser(SYSTEM_TENANT_ID),
    );
    if (!result.isSuccess) return handlerFailureResponse(c, result.error, statusMap);

    // @cast-boundary engine-payload — { kind: "auth-session", session } from the passkey login-verify handler
    return loginOutcomeResponse(ctx, c, result.data as LoginOutcome);
  });
}

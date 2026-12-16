import type { Context } from "hono";
import * as z from "zod";
import { Routes } from "./api-constants.ts";
import { inMemoryLoginRateLimiterFallback } from "./auth-rate-limiters.ts";
import type { AuthRouteContext } from "./auth-routes-context.ts";
import { type LoginOutcome, loginOutcomeResponse } from "./auth-routes-login.ts";
import { requireWriteContract, runAnonymousWrite } from "./auth-routes-shared.ts";

const PasskeyLoginVerifyBody = z.object({
  challengeId: z.string().min(1).max(100),
  // The handler validates the WebAuthn assertion itself; the route only checks it is an object.
  response: z.record(z.string(), z.unknown()),
});

// POST /auth/passkey/login-options + /auth/passkey/login-verify — public, mounted when the
// passkey feature registered both handlers. The verify handler needs user verification, so its
// outcome is a session without a further MFA step; it still leaves through loginOutcomeResponse.
export function registerPasskeyRoutes(ctx: AuthRouteContext): void {
  const { api, dispatcher, config, getRateLimitClientKey } = ctx;
  const passkey = config.passkey;
  if (!passkey) return;
  const statusMap = config.loginErrorStatusMap ?? {};
  const optionsContract = requireWriteContract<{
    readonly challengeId: string;
    readonly options: unknown;
  }>("passkey.optionsHandler", passkey.optionsHandler);
  const verifyContract = requireWriteContract<LoginOutcome>(
    "passkey.verifyHandler",
    passkey.verifyHandler,
  );
  const rateLimiter =
    config.loginRateLimit === null
      ? null
      : (config.loginRateLimit ?? inMemoryLoginRateLimiterFallback());

  api.post(Routes.authPasskeyLoginOptions, async (c) => {
    const outcome = await runAnonymousWrite(c, dispatcher, optionsContract, {}, statusMap);
    if (!outcome.ok) return outcome.response;
    return c.json({
      isSuccess: true,
      challengeId: outcome.data.challengeId,
      options: outcome.data.options,
    });
  });

  api.post(Routes.authPasskeyLoginVerify, passkeyLoginVerifyRoute);
  // guard:dup-ok the session-mint MFA-gate guard (scripts/guard-session-mint-mfa-gate.test.ts) reads each
  // minting route block by name and needs loginOutcomeResponse inline; a shared mount helper hides the route from it.
  async function passkeyLoginVerifyRoute(c: Context) {
    const parsed = PasskeyLoginVerifyBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ isSuccess: false, error: "invalid_body" }, 400);

    const rateLimitKey = `${getRateLimitClientKey(c)}|passkey-login-verify`;
    if (rateLimiter && !(await rateLimiter.check(rateLimitKey))) {
      return c.json({ isSuccess: false, error: "rate_limited" }, 429);
    }

    const outcome = await runAnonymousWrite(c, dispatcher, verifyContract, parsed.data, statusMap);
    if (!outcome.ok) return outcome.response;
    return loginOutcomeResponse(ctx, c, outcome.data, "passkey");
  }
}

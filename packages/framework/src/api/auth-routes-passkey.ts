import * as z from "zod";
import { Routes } from "./api-constants.ts";
import { inMemoryLoginRateLimiterFallback } from "./auth-rate-limiters.ts";
import type { AuthRouteContext } from "./auth-routes-context.ts";
import { type LoginOutcome, mountLoginOutcomeRoute } from "./auth-routes-login.ts";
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
  const { api, dispatcher, config } = ctx;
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

  mountLoginOutcomeRoute(ctx, {
    path: Routes.authPasskeyLoginVerify,
    bodySchema: PasskeyLoginVerifyBody,
    rateLimitKeySuffix: "passkey-login-verify",
    contract: verifyContract,
    rateLimiter,
  });
}

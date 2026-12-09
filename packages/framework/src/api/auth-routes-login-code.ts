import * as z from "zod";
import { MAX_RETURN_PATH_LENGTH } from "../utils/return-path-limit.ts";
import { Routes } from "./api-constants.ts";
import { inMemoryLoginRateLimiterFallback } from "./auth-rate-limiters.ts";
import type { AuthRouteContext } from "./auth-routes-context.ts";
import { type LoginOutcome, mountLoginOutcomeRoute } from "./auth-routes-login.ts";
import { requireWriteContract, runAnonymousWrite } from "./auth-routes-shared.ts";

const RequestLoginCodeBody = z.object({
  email: z.email(),
  returnTo: z.string().max(MAX_RETURN_PATH_LENGTH).optional().catch(undefined),
});

const LoginWithCodeBody = z.object({
  requestId: z.string().min(1),
  code: z.string().min(1),
});

// POST /auth/request-login-code + /auth/login-with-code — public, only mounted when the feature
// registered both handlers. The request answers { requestId } for known and unknown addresses
// alike; the code only travels by mail. The second route answers exactly like /auth/login.
export function registerLoginCodeRoutes(ctx: AuthRouteContext): void {
  const { api, dispatcher, config } = ctx;
  const loginCode = config.loginCode;
  if (!loginCode) return;
  const statusMap = config.loginErrorStatusMap ?? {};
  const requestContract = requireWriteContract<{ readonly requestId: string }>(
    "loginCode.requestHandler",
    loginCode.requestHandler,
  );
  const loginContract = requireWriteContract<LoginOutcome>(
    "loginCode.loginHandler",
    loginCode.loginHandler,
  );
  const rateLimiter =
    config.loginRateLimit === null
      ? null
      : (config.loginRateLimit ?? inMemoryLoginRateLimiterFallback());

  api.post(Routes.authRequestLoginCode, async (c) => {
    const parsed = RequestLoginCodeBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ isSuccess: false, error: "invalid_body" }, 400);

    const outcome = await runAnonymousWrite(c, dispatcher, requestContract, parsed.data, statusMap);
    if (!outcome.ok) return outcome.response;
    return c.json({ isSuccess: true, requestId: outcome.data.requestId });
  });

  mountLoginOutcomeRoute(ctx, {
    path: Routes.authLoginWithCode,
    bodySchema: LoginWithCodeBody,
    rateLimitKeySuffix: "login-with-code",
    contract: loginContract,
    rateLimiter,
  });
}

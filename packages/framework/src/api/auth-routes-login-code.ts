import * as z from "zod";
import { createAnonymousUser } from "../engine/system-user.ts";
import { SYSTEM_TENANT_ID } from "../engine/types/index.ts";
import { MAX_RETURN_PATH_LENGTH } from "../utils/return-path-limit.ts";
import { Routes } from "./api-constants.ts";
import { inMemoryLoginRateLimiterFallback } from "./auth-rate-limiters.ts";
import type { AuthRouteContext } from "./auth-routes-context.ts";
import { type LoginOutcome, loginOutcomeResponse } from "./auth-routes-login.ts";
import { handlerFailureResponse } from "./auth-routes-shared.ts";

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
  const { api, dispatcher, config, getClientIp } = ctx;
  const loginCode = config.loginCode;
  if (!loginCode) return;
  const statusMap = config.loginErrorStatusMap ?? {};
  const rateLimiter =
    config.loginRateLimit === null
      ? null
      : (config.loginRateLimit ?? inMemoryLoginRateLimiterFallback());

  api.post(Routes.authRequestLoginCode, async (c) => {
    const parsed = RequestLoginCodeBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ isSuccess: false, error: "invalid_body" }, 400);

    const result = await dispatcher.write(
      loginCode.requestHandler,
      parsed.data,
      createAnonymousUser(SYSTEM_TENANT_ID),
    );
    if (!result.isSuccess) return handlerFailureResponse(c, result.error, statusMap);
    return c.json({ isSuccess: true, ...(result.data as { requestId: string }) });
  });

  api.post(Routes.authLoginWithCode, async (c) => {
    const parsed = LoginWithCodeBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ isSuccess: false, error: "invalid_body" }, 400);

    // Bucketed by IP only: the code store caps attempts per requestId, this bounds requestId spraying.
    const rateLimitKey = `${getClientIp(c)}|login-with-code`;
    if (rateLimiter && !(await rateLimiter.check(rateLimitKey))) {
      return c.json({ isSuccess: false, error: "rate_limited" }, 429);
    }

    const result = await dispatcher.write(
      loginCode.loginHandler,
      parsed.data,
      createAnonymousUser(SYSTEM_TENANT_ID),
    );
    if (!result.isSuccess) return handlerFailureResponse(c, result.error, statusMap);

    // @cast-boundary engine-payload — same LoginResult shapes as the password login handler
    return loginOutcomeResponse(ctx, c, result.data as LoginOutcome);
  });
}

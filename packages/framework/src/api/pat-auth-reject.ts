import type { SessionUser } from "../engine/types/index.ts";
import type { MiddlewareRejectCode } from "./auth-middleware.ts";

// Rejections that happen in /api/* middleware, before any route runs. The audit feature sets the
// hook to log them; a throwing hook never changes the HTTP answer.
export type PatRejectReason =
  | "rate_limit"
  | "pat_mcp_only"
  | "pat_not_mcp"
  | "pat_dispatcher_routes_only";

export type PatRejectedHook = (info: {
  readonly user: SessionUser;
  readonly reason: PatRejectReason;
}) => void | Promise<void>;

export async function notifyPatRejected(
  hook: PatRejectedHook | undefined,
  user: SessionUser,
  reason: PatRejectReason,
): Promise<void> {
  if (hook === undefined) return;
  try {
    await hook({ user, reason });
  } catch {
    // Logging a rejection must not turn a 403/429 into a 500.
  }
}

export const PAT_RATE_LIMITED_CODE = "pat_rate_limited";

export const patAuthRejectHttpStatus = {
  missing_token: 401,
  invalid_token: 401,
  ambiguous_auth: 400,
  [PAT_RATE_LIMITED_CODE]: 429,
} as const satisfies Partial<Record<MiddlewareRejectCode | typeof PAT_RATE_LIMITED_CODE, number>>;

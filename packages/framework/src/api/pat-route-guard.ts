import type { Context, MiddlewareHandler, Next } from "hono";
import { AccessDeniedError } from "../errors/index.ts";
import { Routes } from "./api-constants.ts";
import { getUser } from "./auth-middleware.ts";
import {
  notifyPatRejected,
  type PatRejectedHook,
  type PatRejectReason,
} from "./pat-auth-reject.ts";

// Personal Access Tokens are minted for headless dispatcher access plus the
// one MCP route (/api/mcp, which filters the tool catalog by the token's scopes itself).
// Every other /api/* surface (SSE, files, auth/*, feature httpRoutes,
// entry:"user" extraRoutes) must stay off-limits to a PAT regardless of its
// granted scopes — those routes never call assertPatAllowed, so without this
// guard a PAT with any scope (even an empty one) authenticates everywhere a
// cookie/JWT session would.
const PAT_ALLOWED_API_PATHS: ReadonlySet<string> = new Set([
  `/api${Routes.write}`,
  `/api${Routes.batch}`,
  `/api${Routes.query}`,
  `/api${Routes.queryBatch}`,
  `/api${Routes.command}`,
  `/api${Routes.stream}`,
  `/api${Routes.mcp}`,
]);

const MCP_PATH = `/api${Routes.mcp}`;

function isDispatcherPath(path: string): boolean {
  return PAT_ALLOWED_API_PATHS.has(path) && path !== MCP_PATH;
}

async function patDenied(
  c: Context,
  reason: Exclude<PatRejectReason, "rate_limit">,
  message: string,
  onPatRejected: PatRejectedHook | undefined,
): Promise<Response> {
  const user = getUser(c);
  if (user) await notifyPatRejected(onPatRejected, user, reason);
  const denied = new AccessDeniedError({ message, details: { reason } });
  return c.json(
    {
      error: {
        code: denied.code,
        httpStatus: denied.httpStatus,
        message: denied.message,
        i18nKey: denied.i18nKey,
        details: denied.details,
      },
    },
    403,
  );
}

// Must run after an auth guard has resolved getUser(c) — same wiring point
// as buildPatRateLimitGuard. Cookie/JWT users (user.pat undefined) pass
// through untouched.
export function patRouteGuard(onPatRejected?: PatRejectedHook): MiddlewareHandler {
  return async (c: Context, next: Next) => {
    const user = getUser(c);
    if (!user?.pat) return next();
    const isMcpPath = c.req.path === MCP_PATH;
    // A stolen MCP token must not reach the dispatcher: /api/query would skip the MCP risk
    // filter, the pii cut, the access log and the row budget. The reverse keeps api tokens off MCP.
    if (user.pat.kind === "mcp" && !isMcpPath) {
      return patDenied(
        c,
        "pat_mcp_only",
        "this token is an MCP token and only valid for /api/mcp",
        onPatRejected,
      );
    }
    if (isMcpPath && user.pat.kind !== "mcp") {
      return patDenied(
        c,
        "pat_not_mcp",
        "/api/mcp only accepts tokens created as MCP tokens",
        onPatRejected,
      );
    }
    if (!isMcpPath && !isDispatcherPath(c.req.path)) {
      return patDenied(
        c,
        "pat_dispatcher_routes_only",
        "personal access tokens are only valid for the dispatcher API (write, batch, query, query-batch, command, stream) and /api/mcp",
        onPatRejected,
      );
    }
    return next();
  };
}

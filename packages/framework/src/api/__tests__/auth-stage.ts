// The unit stage of the auth tests: a dispatcher that answers from the test, and an app that mounts
// the auth routes behind the same cookie and JWT middleware as the server.

import { Hono } from "hono";
import type { SessionUser, TenantId } from "../../engine/types/index.ts";
import type { BatchResult, Dispatcher, WriteResult } from "../../pipeline/dispatcher.ts";
import { type HandlerType, resolveType } from "../../pipeline/dispatcher-utils.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { PUBLIC_API_PATHS } from "../api-constants.ts";
import { authMiddleware } from "../auth-middleware.ts";
import { type AuthRoutesConfig, createAuthRoutes } from "../auth-routes.ts";
import { createJwtHelper, type JwtHelper } from "../jwt.ts";
import { resolveSessionCookies, sessionCookiesMiddleware } from "../session-cookies.ts";

export const TEST_JWT_SECRET = "test-secret-not-real-jwt-signing-key-for-api-tests";

export function stubDispatcher(overrides: Partial<Dispatcher> = {}): Dispatcher {
  return {
    async write(): Promise<WriteResult> {
      return { isSuccess: true, data: { kind: "auth-session", session: TestUsers.user } };
    },
    async query(): Promise<unknown> {
      return [];
    },
    async *stream(): AsyncGenerator<unknown> {},
    async command(): Promise<void> {},
    async batch(): Promise<BatchResult> {
      return { isSuccess: true, results: [] };
    },
    async resolveAuthClaims(): Promise<Record<string, unknown>> {
      return {};
    },
    async resolveActiveMembership() {
      return { kind: "rejected", reason: "not_a_member" };
    },
    createMemberReader() {
      return async () => {
        throw new Error("createMemberReader not available in this stub");
      };
    },
    ...overrides,
  };
}

/** Answers every write with `result` and keeps what was dispatched. */
export function recordingDispatcher(result: WriteResult, overrides: Partial<Dispatcher> = {}) {
  const writes: { type: string; payload: unknown; userId: string }[] = [];
  const dispatcher = stubDispatcher({
    async write(type: HandlerType, payload: unknown, user: SessionUser): Promise<WriteResult> {
      writes.push({ type: resolveType(type), payload, userId: user.id });
      return result;
    },
    ...overrides,
  });
  return { dispatcher, writes };
}

/** The caller is an active member of this one tenant and of no other. */
export const memberOf = (tenantId: TenantId, roles: readonly string[]): Partial<Dispatcher> => ({
  async resolveActiveMembership(_userId, askedTenantId) {
    return askedTenantId === tenantId
      ? { kind: "active", membership: { tenantId, roles } }
      : { kind: "rejected", reason: "not_a_member" };
  },
});

export function authApp(
  config: Partial<AuthRoutesConfig> = {},
  dispatcher: Dispatcher = stubDispatcher(),
  jwt: JwtHelper = createJwtHelper(TEST_JWT_SECRET),
): Hono {
  const app = new Hono();
  const { secureCookies, cookieDomain } = config;
  app.use("*", sessionCookiesMiddleware(resolveSessionCookies({ secureCookies, cookieDomain })));
  const jwtGuard = authMiddleware(jwt);
  app.use("/api/*", async (c, next) =>
    PUBLIC_API_PATHS.has(c.req.path) ? next() : jwtGuard(c, next),
  );
  const routes = createAuthRoutes(dispatcher, jwt, {
    membershipQuery: "tenant:query:memberships",
    loginHandler: "auth:write:login",
    loginRateLimit: null,
    ...config,
  });
  app.route("/api", routes);
  return app;
}

export const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

export const post = async (
  app: Hono,
  path: string,
  body?: unknown,
  headers: Record<string, string> = {},
): Promise<Response> =>
  app.request(path, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });

/** "200", or the status with the error a client reads: "429 rate_limited". */
export async function answerOf(response: Response): Promise<string> {
  const body: { error?: string | { code: string; details?: { reason?: string } } } =
    await response.json();
  if (!body.error) return String(response.status);
  const { error } = body;
  const reason = typeof error === "string" ? error : (error.details?.reason ?? error.code);
  return `${response.status} ${reason}`;
}

/** The answers to the same attempts one after another, so each sees the counter of the last. */
export async function answersInTurn(requests: readonly (() => Promise<Response>)[]) {
  const answers: string[] = [];
  for (const request of requests) answers.push(await answerOf(await request()));
  return answers;
}

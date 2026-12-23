// auth-routes invalid_body + invite-accept success paths — HTTP-layer only,
// stub Dispatcher (same pattern as auth-routes-mfa-verify.test.ts).

import { describe, expect, test } from "bun:test";
import { getSetCookies } from "@cosmicdrift/kumiko-testing/helpers";
import type { Hono } from "hono";
import { Hono as HonoCtor } from "hono";
import type { SessionUser, TenantId } from "../../engine/types/index.ts";
import type { BatchResult, Dispatcher, WriteResult } from "../../pipeline/dispatcher.ts";
import { type HandlerType, resolveType } from "../../pipeline/dispatcher-utils.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { PUBLIC_API_PATHS } from "../api-constants.ts";
import { authMiddleware } from "../auth-middleware.ts";
import { type AuthRoutesConfig, createAuthRoutes } from "../auth-routes.ts";
import { createJwtHelper } from "../jwt.ts";
import { AUTH_COOKIE_BASE, CSRF_COOKIE_BASE } from "../session-cookies.ts";

const JWT_SECRET = "auth-routes-invalid-body-invite-secret-min-32-chars";
const INVITE_ACCEPT_QN = "auth:write:invite-accept";
const INVITE_LOGIN_QN = "auth:write:invite-accept-with-login";

function createStubDispatcher(overrides?: Partial<Dispatcher>): Dispatcher {
  const base: Dispatcher = {
    async write(): Promise<WriteResult> {
      const ok: WriteResult = { isSuccess: true, data: { kind: "noop" } };
      return ok;
    },
    async query(): Promise<unknown> {
      return [];
    },
    async command(): Promise<void> {},
    async batch(): Promise<BatchResult> {
      return { isSuccess: true, results: [] };
    },
    async resolveAuthClaims(): Promise<Record<string, unknown>> {
      return {};
    },
    // Not exercised by these routes — always "not_a_member" is fine.
    async resolveActiveMembership() {
      return { kind: "rejected", reason: "not_a_member" };
    },
    // Stream API added with r.streamHandler — stub unused in these routes.
    async *stream(): AsyncGenerator<unknown> {},
    // Not exercised by these routes.
    createMemberReader() {
      return async () => {
        throw new Error("createMemberReader not available in this stub");
      };
    },
  };
  return { ...base, ...overrides };
}

async function buildApp(
  overrides: Partial<AuthRoutesConfig> = {},
  dispatcher: Dispatcher = createStubDispatcher(),
): Promise<{ app: Hono; validToken: string }> {
  const jwt = createJwtHelper(JWT_SECRET);
  const validToken = await jwt.sign(TestUsers.user);
  const config: AuthRoutesConfig = {
    membershipQuery: "tenant:query:memberships",
    loginHandler: "auth:write:login",
    loginRateLimit: null,
    ...overrides,
  };
  const app = new HonoCtor();
  const jwtGuard = authMiddleware(jwt);
  app.use("/api/*", async (c, next) => {
    if (PUBLIC_API_PATHS.has(c.req.path)) return next();
    return jwtGuard(c, next);
  });
  app.route("/api", createAuthRoutes(dispatcher, jwt, config));
  return { app, validToken };
}

const inviteConfig: AuthRoutesConfig["invite"] = {
  acceptHandler: INVITE_ACCEPT_QN,
  acceptWithLoginHandler: INVITE_LOGIN_QN,
  signupCompleteHandler: "auth:write:invite-signup-complete",
};

function recordingDispatcher(data: unknown) {
  const writes: Array<{ qn: string; payload: unknown; user: SessionUser }> = [];
  const dispatcher = createStubDispatcher({
    async write(qn: HandlerType, payload: unknown, user: SessionUser): Promise<WriteResult> {
      writes.push({ qn: resolveType(qn), payload, user });
      return { isSuccess: true, data };
    },
  });
  return { writes, dispatcher };
}

function post(app: Hono, path: string, body: unknown, token?: string) {
  return app.request(path, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token && { Authorization: `Bearer ${token}` }),
    },
    body: JSON.stringify(body),
  });
}

const session = { kind: "auth-session", session: TestUsers.user };
const tenantId = TestUsers.otherTenant.tenantId as TenantId;

describe("auth routes — invalid_body before dispatch", () => {
  test("login: 400 when password field is missing", async () => {
    const { writes, dispatcher } = recordingDispatcher(session);
    const { app } = await buildApp({}, dispatcher);
    const res = await post(app, "/api/auth/login", { email: "a@b.c" });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: "invalid_body" });
    expect(writes).toEqual([]);
  });

  test.each([
    ["invite-accept: 400 on an empty body", "/api/auth/invite-accept", {}],
    [
      "invite-accept-with-login: 400 when email missing",
      "/api/auth/invite-accept-with-login",
      { token: "t", password: "long-enough-pw" },
    ],
  ])("%s", async (_name, path, payload) => {
    const { writes, dispatcher } = recordingDispatcher(session);
    const { app, validToken } = await buildApp({ invite: inviteConfig }, dispatcher);
    const res = await post(app, path, payload, validToken);
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ isSuccess: false, error: "invalid_body" });
    expect(writes).toEqual([]);
  });
});

describe("POST /auth/invite-accept", () => {
  test("requires JWT — not a public route", async () => {
    expect(PUBLIC_API_PATHS.has("/api/auth/invite-accept")).toBe(false);

    const { writes, dispatcher } = recordingDispatcher({ kind: "noop" });
    const { app } = await buildApp({ invite: inviteConfig }, dispatcher);
    const res = await post(app, "/api/auth/invite-accept", { inviteToken: "t" });
    expect(res.status).toBe(401);
    expect(writes).toEqual([]);
  });

  test("success returns tenantId, role, alreadyMember", async () => {
    const accepted = { tenantId, role: "Editor", alreadyMember: true };
    const { writes, dispatcher } = recordingDispatcher({ kind: "invite-accepted", ...accepted });
    const { app, validToken } = await buildApp({ invite: inviteConfig }, dispatcher);
    const token = "invite-token-abc";
    const res = await post(app, "/api/auth/invite-accept", { token }, validToken);
    expect(res.status).toBe(200);
    expect(writes.map((w) => [w.qn, w.payload, w.user.id])).toEqual([
      [INVITE_ACCEPT_QN, { token }, TestUsers.user.id],
    ]);
    expect(await res.json()).toEqual({ isSuccess: true, ...accepted });
  });
});

describe("POST /auth/invite-accept-with-login — success", () => {
  test("success mints JWT + cookies", async () => {
    const data = { ...session, tenantId, role: "User" };
    const { writes, dispatcher } = recordingDispatcher(data);
    const { app } = await buildApp({ invite: inviteConfig }, dispatcher);
    const credentials = { token: "invite-t", email: "user@example.com", password: "password123" };
    const res = await post(app, "/api/auth/invite-accept-with-login", credentials);
    expect(res.status).toBe(200);
    expect(writes.map((w) => [w.qn, w.payload])).toEqual([[INVITE_LOGIN_QN, credentials]]);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toMatchObject({ isSuccess: true, tenantId, role: "User" });
    expect(typeof body["token"]).toBe("string");
    expect(getSetCookies(res).get(AUTH_COOKIE_BASE)).toBeDefined();
    expect(getSetCookies(res).get(CSRF_COOKIE_BASE)).toBeDefined();
  });
});

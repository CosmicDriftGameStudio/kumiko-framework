// POST /auth/login-link-info: the route runs as SYSTEM, so it carries its own per-IP limit.
// Stub dispatcher; the real query is covered by the login-link integration test.

import { describe, expect, test } from "bun:test";
import { Hono } from "hono";
import type { BatchResult, Dispatcher, WriteResult } from "../../pipeline/dispatcher.ts";
import { createAuthRoutes, createInMemoryLoginRateLimiter } from "../auth-routes.ts";
import { LoginLinkRequestBody } from "../auth-routes-shared.ts";
import { createJwtHelper } from "../jwt.ts";

const JWT_SECRET = "auth-routes-login-link-info-test-secret-min-32-chars";
const INFO_QN = "auth-email-password:query:login-link-info";

function createStubDispatcher(overrides?: Partial<Dispatcher>): Dispatcher {
  const base: Dispatcher = {
    async write(): Promise<WriteResult> {
      return { isSuccess: true, data: {} };
    },
    async query(): Promise<unknown> {
      return { state: "expired" };
    },
    async *stream(): AsyncGenerator<unknown> {},
    async command(): Promise<void> {},
    async batch(): Promise<BatchResult> {
      const ok: BatchResult = { isSuccess: true, results: [] };
      return ok;
    },
    async resolveAuthClaims(): Promise<Record<string, unknown>> {
      return {};
    },
    // Not exercised by these routes — always "not_a_member" is fine.
    async resolveActiveMembership() {
      return { kind: "rejected", reason: "not_a_member" };
    },
    // Not exercised by these routes.
    createMemberReader() {
      return async () => {
        throw new Error("createMemberReader not available in this stub");
      };
    },
  };
  return { ...base, ...overrides };
}

function buildApp(
  rateLimit: ReturnType<typeof createInMemoryLoginRateLimiter> | null,
  dispatcher: Dispatcher = createStubDispatcher(),
): Hono {
  const app = new Hono();
  app.route(
    "/api",
    createAuthRoutes(dispatcher, createJwtHelper(JWT_SECRET), {
      membershipQuery: "tenant:query:memberships",
      loginLink: {
        requestHandler: "auth-email-password:write:request-login-link",
        infoHandler: INFO_QN,
      },
      loginRateLimit: rateLimit,
    }),
  );
  return app;
}

function infoRequest(body: unknown): Request {
  return new Request("http://localhost/api/auth/login-link-info", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("POST /auth/login-link-info", () => {
  test("answers 429 rate_limited after the IP's cap, before dispatching", async () => {
    let dispatched = 0;
    const app = buildApp(
      createInMemoryLoginRateLimiter(2, 60_000),
      createStubDispatcher({
        async query(): Promise<unknown> {
          dispatched += 1;
          return { state: "expired" };
        },
      }),
    );
    expect((await app.request(infoRequest({ token: "t" }))).status).toBe(200);
    expect((await app.request(infoRequest({ token: "t" }))).status).toBe(200);
    const third = await app.request(infoRequest({ token: "t" }));
    expect(third.status).toBe(429);
    expect(((await third.json()) as { error: string }).error).toBe("rate_limited");
    expect(dispatched).toBe(2);
  });

  test("400 on a body without a token, and not mounted without infoHandler", async () => {
    const app = buildApp(null);
    expect((await app.request(infoRequest({}))).status).toBe(400);
    const bare = new Hono();
    bare.route(
      "/api",
      createAuthRoutes(createStubDispatcher(), createJwtHelper(JWT_SECRET), {
        membershipQuery: "tenant:query:memberships",
        loginLink: { requestHandler: "auth-email-password:write:request-login-link" },
        loginRateLimit: null,
      }),
    );
    expect((await bare.request(infoRequest({ token: "t" }))).status).toBe(404);
  });
});

describe("LoginLinkRequestBody source", () => {
  test("a valid source is kept, an invalid one is dropped without voiding the body", () => {
    expect(LoginLinkRequestBody.parse({ email: "a@example.com", source: "weekly-46" })).toEqual({
      email: "a@example.com",
      source: "weekly-46",
    });
    expect(LoginLinkRequestBody.parse({ email: "a@example.com", source: "no good!" })).toEqual({
      email: "a@example.com",
    });
    expect(LoginLinkRequestBody.parse({ token: "t", source: "x".repeat(65) })).toEqual({
      token: "t",
    });
  });
});

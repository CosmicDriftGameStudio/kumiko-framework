// r.httpRoute: a route with `anonymous: false` sits behind the same session chain as /api/*, and
// every handler gets deps to run handlers in-process and to learn the tenant of the host.

import { describe, expect, test } from "bun:test";
import { probeWriteHandler, setupTestStackForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import type { TestStackOptions } from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { defineFeature, SYSTEM_ROLE } from "../../engine/index.ts";
import { TestUsers, testTenantId } from "../../seeding/seed-users.ts";
import { getUser } from "../auth-middleware.ts";
import {
  type ApiCall,
  dispatch,
  okBody,
  refusalOf,
  send,
  sessionCookie,
  TENANT,
  withCsrf,
} from "./api-stage.ts";

const { admin, user } = TestUsers;
const GONE_TENANT = testTenantId(2);
const APP_ORIGIN = "https://app.example.test";

const AS_SYSTEM = { as: "system", tenantId: TENANT } as const;
const AS_SESSION = { as: "session" } as const;

let adminWriteRuns = 0;
let openWriteRuns = 0;

const feature = defineFeature("routes", (r) => {
  r.httpRoute({
    method: "GET",
    path: "/public",
    anonymous: true,
    handler: (c) => c.json({ ok: true }),
  });
  for (const method of ["GET", "POST"] as const) {
    r.httpRoute({
      method,
      path: "/private",
      anonymous: false,
      handler: (c) => c.json({ id: getUser(c).id }),
    });
  }
  r.httpRoute({
    method: "GET",
    path: "/host-tenant",
    anonymous: true,
    handler: async (c, { hostTenantId }) => c.json({ tenantId: await hostTenantId() }),
  });

  const double = async (_ctx: unknown, { n }: { n: number }) => ({ doubled: n * 2 });
  const number = z.object({ n: z.number() });
  r.writeHandler({
    ...probeWriteHandler("system-only", number, double, [SYSTEM_ROLE]),
    dispatchOnly: true,
  });
  r.writeHandler(
    probeWriteHandler("admin-only", z.object({}), async () => ({ runs: ++adminWriteRuns }), [
      "Admin",
    ]),
  );
  r.writeHandler({
    ...probeWriteHandler("open", z.object({}), async () => ({ runs: ++openWriteRuns })),
    access: { openToAll: { reason: "Test handler every signed-in caller may reach" } },
  });

  const dispatchRoute = (
    path: string,
    handler: "system-only" | "admin-only" | "open",
    caller: typeof AS_SYSTEM | typeof AS_SESSION,
    allowed?: string,
    anonymous = true,
  ) =>
    r.httpRoute({
      method: "POST",
      path,
      anonymous,
      ...(allowed && {
        systemDispatch: {
          reason: "Test route that runs a handler as the system user",
          allow: [`routes:write:${allowed}`],
        },
      }),
      handler: async (c, deps) =>
        c.json(await deps.dispatch.write(`routes:write:${handler}`, { n: 21 }, caller)),
    });
  dispatchRoute("/as-system", "system-only", AS_SYSTEM, "system-only");
  dispatchRoute("/as-system/not-listed", "open", AS_SYSTEM, "system-only");
  dispatchRoute("/as-system/not-declared", "system-only", AS_SYSTEM);
  dispatchRoute("/as-system/for-admins", "admin-only", AS_SYSTEM, "admin-only");
  dispatchRoute("/as-session", "admin-only", AS_SESSION, undefined, false);
  dispatchRoute("/as-session/anonymous", "admin-only", AS_SESSION);
});

// anonymousAccess is wired on purpose: without it a private route mounted behind the wrong guard
// would answer 401 as well.
const options: TestStackOptions = {
  features: [feature],
  anonymousAccess: {
    tenantResolver: (c) => {
      const tenants: Record<string, typeof TENANT> = { "a.test": TENANT, "gone.test": GONE_TENANT };
      return tenants[c.req.header("host") ?? ""] ?? null;
    },
    resolverTrust: "authoritative",
    tenantExists: (id) => id === TENANT,
  },
};
const stack = setupTestStackForSuite(() => options);
const originStack = setupTestStackForSuite(() => ({
  ...options,
  // Nobody signs in here, so the membership query is never asked.
  authConfig: { membershipQuery: "routes:query:nonexistent", allowedOrigins: [APP_ORIGIN] },
}));

const callFrom = (host: string, call: ApiCall = {}): ApiCall => ({
  ...call,
  headers: { host, ...call.headers },
});

describe("who may call a route", () => {
  test("a public route answers without a session", async () => {
    expect(await okBody(await send(stack, "GET /public"))).toEqual({ ok: true });
  });

  test("a private route refuses a visitor even where the host names a tenant", async () => {
    expect(await refusalOf(await send(stack, "GET /private", callFrom("a.test")))).toBe(
      "401 missing_token auth.errors.missingToken",
    );
  });

  // Hono answers HEAD through the GET route while c.req.method stays "HEAD".
  test("HEAD passes the same guard as GET", async () => {
    expect((await send(stack, "HEAD /private", callFrom("a.test"))).status).toBe(401);
    expect((await send(stack, "HEAD /private", { as: user })).status).toBe(200);
  });

  test("a private route sees the signed-in user", async () => {
    expect(await okBody(await send(stack, "GET /private", { as: user }))).toEqual({ id: user.id });
  });

  test("a cookie session needs the CSRF token to POST", async () => {
    const cookie = await sessionCookie(stack, user);
    const without = await send(stack, "POST /private", { headers: { cookie } });
    expect(await refusalOf(without)).toBe("403 csrf_token_mismatch auth.errors.csrfTokenMismatch");
    const withToken = await send(stack, "POST /private", { headers: withCsrf(cookie) });
    expect(await okBody(withToken)).toEqual({ id: user.id });
  });

  test("a cookie session posts only from an allowed origin, whatever its CSRF token", async () => {
    const headers = withCsrf(await sessionCookie(originStack, user));
    const postFrom = (origin: string) =>
      send(originStack, "POST /private", { headers: { ...headers, origin } });
    expect(await refusalOf(await postFrom("https://evil.example.test"))).toBe(
      "403 origin_not_allowed auth.errors.originNotAllowed",
    );
    expect(await okBody(await postFrom(APP_ORIGIN))).toEqual({ id: user.id });
  });
});

describe("deps.dispatch", () => {
  test("the system caller runs a listed handler that stays closed over /api/write", async () => {
    const answer = await okBody(await send(stack, "POST /as-system"));
    expect(answer).toMatchObject({ isSuccess: true, data: { doubled: 42 } });
    const direct = await dispatch(
      stack,
      "write",
      "routes:write:system-only",
      { n: 1 },
      { as: admin },
    );
    expect(await refusalOf(direct)).toBe("404 not_found errors.notFound (handler_not_found)");
  });

  // A session caller on an anonymous route is a programming error, not a silent anonymous call.
  test.each([
    [
      "a handler the route does not list, although open to everyone",
      "/as-system/not-listed",
      "does not allow",
    ],
    [
      "the system caller on a route that does not declare it",
      "/as-system/not-declared",
      "needs a systemDispatch",
    ],
    [
      "the session caller on an anonymous route",
      "/as-session/anonymous",
      "needs a route with anonymous: false",
    ],
  ])("refuses %s", async (_name, path, cause) => {
    const runsBefore = [adminWriteRuns, openWriteRuns];
    const answer = await send(stack, `POST ${path}`);
    expect(answer.status).toBe(500);
    // Only outside production the answer names the cause.
    expect(await answer.json()).toMatchObject({
      error: {
        code: "internal_error",
        i18nKey: "errors.internal",
        details: { causeMessage: expect.stringContaining(cause) },
      },
    });
    expect([adminWriteRuns, openWriteRuns]).toEqual(runsBefore);
  });

  test("a listed handler for admins still refuses the system caller", async () => {
    const runsBefore = adminWriteRuns;
    expect(await refusalOf(await send(stack, "POST /as-system/for-admins"))).toBe(
      "200 access_denied errors.access.denied",
    );
    expect(adminWriteRuns).toBe(runsBefore);
  });

  test("the session caller runs as the signed-in user", async () => {
    const answer = await okBody(await send(stack, "POST /as-session", { as: admin }));
    expect(answer).toMatchObject({ isSuccess: true, data: { runs: adminWriteRuns } });
    expect(await refusalOf(await send(stack, "POST /as-session", { as: user }))).toBe(
      "200 access_denied errors.access.denied",
    );
  });
});

describe("deps.hostTenantId", () => {
  test.each([
    ["a host of an existing tenant", callFrom("a.test"), TENANT],
    ["a host whose tenant is gone", callFrom("gone.test"), null],
    [
      "an unknown host, although X-Tenant names a tenant",
      callFrom("other.test", { headers: { "x-tenant": TENANT } }),
      null,
    ],
  ])("%s", async (_name, call, tenantId) => {
    expect(await okBody(await send(stack, "GET /host-tenant", call))).toEqual({ tenantId });
  });
});

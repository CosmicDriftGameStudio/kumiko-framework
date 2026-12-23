// r.httpRoute handlers run write and query handlers in-process through deps.dispatch: the same
// access checks as /api/write, no HTTP loop, and the system caller reaches only handlers that
// grant the system role.
import { describe, expect, test } from "bun:test";
import { setupTestStackForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { defineFeature, SYSTEM_ROLE } from "../../engine/index.ts";
import type { TenantId } from "../../engine/types/identifiers.ts";
import { TestUsers } from "../../seeding/seed-users.ts";

const TENANT_ID = "00000000-0000-4000-8000-000000000001" as TenantId;
const AS_SYSTEM = { as: "system", tenantId: TENANT_ID } as const;
const AS_SESSION = { as: "session" } as const;

const SYSTEM_DISPATCH = {
  reason: "Test route that doubles a number as the system user",
  allow: ["route-dispatch:write:system-only"],
};
const ADMIN_SYSTEM_DISPATCH = {
  reason: "Test route that tries a handler for admins only",
  allow: ["route-dispatch:write:admin-only"],
};
let openWriteRuns = 0;

const route = (
  path: string,
  write: "system-only" | "admin-only" | "open-write",
  caller: typeof AS_SYSTEM | typeof AS_SESSION,
  options: { anonymous?: boolean; systemDispatch?: typeof SYSTEM_DISPATCH } = {},
) => ({ path, write, caller, anonymous: true, ...options });

const routes = [
  route("/dispatch-system-unlisted", "open-write", AS_SYSTEM, {
    systemDispatch: SYSTEM_DISPATCH,
  }),
  route("/dispatch-system-no-optin", "system-only", AS_SYSTEM),
  route("/dispatch-system", "system-only", AS_SYSTEM, { systemDispatch: SYSTEM_DISPATCH }),
  route("/dispatch-system-admin", "admin-only", AS_SYSTEM, {
    systemDispatch: ADMIN_SYSTEM_DISPATCH,
  }),
  route("/dispatch-session-anonymous", "admin-only", AS_SESSION),
  route("/dispatch-session", "admin-only", AS_SESSION, { anonymous: false }),
];

const feature = defineFeature("route-dispatch", (r) => {
  r.writeHandler({
    name: "system-only",
    schema: z.object({ n: z.number() }),
    access: { roles: [SYSTEM_ROLE] },
    dispatchOnly: true,
    handler: async (event) => ({
      isSuccess: true as const,
      data: { doubled: event.payload.n * 2 },
    }),
  });
  r.writeHandler({
    name: "admin-only",
    schema: z.object({}),
    access: { roles: ["Admin"] },
    handler: async () => ({ isSuccess: true as const, data: { ok: true } }),
  });
  r.writeHandler({
    name: "open-write",
    schema: z.object({}),
    access: { openToAll: { reason: "Test handler every signed-in caller may reach" } },
    handler: async () => {
      openWriteRuns += 1;
      return { isSuccess: true as const, data: { ok: true } };
    },
  });
  for (const { path, write, caller, anonymous, systemDispatch } of routes) {
    const payload = write === "system-only" ? { n: 21 } : {};
    r.httpRoute({
      method: "POST",
      path,
      anonymous,
      ...(systemDispatch && { systemDispatch }),
      handler: async (c, deps) =>
        c.json(await deps.dispatch.write(`route-dispatch:write:${write}`, payload, caller)),
    });
  }
});

const stack = setupTestStackForSuite(() => ({ features: [feature] }));

const post = (path: string, headers?: Record<string, string>) =>
  stack.app.request(path, { method: "POST", headers });

describe("r.httpRoute deps.dispatch", () => {
  test("a listed handler runs in-process and stays closed over /api/write", async () => {
    const res = await post("/dispatch-system");
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ isSuccess: true, data: { doubled: 42 } });
    const http = await stack.http.writeErr(
      "route-dispatch:write:system-only",
      { n: 1 },
      TestUsers.admin,
    );
    expect(http.httpStatus).toBe(404);
  });

  // A session caller on an anonymous route is a programming error, not a silent anonymous call.
  test.each([
    ["a handler outside allow, although open to every caller", "/dispatch-system-unlisted"],
    ["a route without systemDispatch has no system caller", "/dispatch-system-no-optin"],
    ["session caller on an anonymous route", "/dispatch-session-anonymous"],
  ])("refused with 500: %s", async (_case, path) => {
    const before = openWriteRuns;
    const res = await post(path);
    expect(res.status).toBe(500);
    expect(openWriteRuns).toBe(before);
  });

  test("a listed handler that names only user roles still refuses the system caller", async () => {
    const res = await post("/dispatch-system-admin");
    const body = (await res.json()) as { isSuccess: boolean; error?: { httpStatus?: number } };
    expect(body.isSuccess).toBe(false);
    expect(JSON.stringify(body)).toContain("access_denied");
  });

  test("session caller runs as the signed-in user", async () => {
    const token = await stack.jwt.sign(TestUsers.admin);
    const res = await post("/dispatch-session", { Authorization: `Bearer ${token}` });
    expect(await res.json()).toMatchObject({ isSuccess: true, data: { ok: true } });
  });
});

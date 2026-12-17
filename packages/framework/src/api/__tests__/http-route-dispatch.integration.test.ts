// r.httpRoute handlers run write and query handlers in-process through deps.dispatch: the same
// access checks as /api/write, no HTTP loop, and the system caller reaches only handlers that
// grant the system role.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { defineFeature, SYSTEM_ROLE } from "../../engine/index.ts";
import type { TenantId } from "../../engine/types/identifiers.ts";
import { TestUsers } from "../../seeding/seed-users.ts";

const TENANT_ID = "00000000-0000-4000-8000-000000000001" as TenantId;

const SYSTEM_DISPATCH = {
  reason: "Test route that doubles a number as the system user",
  allow: ["route-dispatch:write:system-only"],
};
let openWriteRuns = 0;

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
  r.httpRoute({
    method: "POST",
    path: "/dispatch-system-unlisted",
    anonymous: true,
    systemDispatch: SYSTEM_DISPATCH,
    handler: async (c, deps) =>
      c.json(
        await deps.dispatch.write(
          "route-dispatch:write:open-write",
          {},
          { as: "system", tenantId: TENANT_ID },
        ),
      ),
  });
  r.httpRoute({
    method: "POST",
    path: "/dispatch-system-no-optin",
    anonymous: true,
    handler: async (c, deps) =>
      c.json(
        await deps.dispatch.write(
          "route-dispatch:write:system-only",
          { n: 1 },
          { as: "system", tenantId: TENANT_ID },
        ),
      ),
  });
  r.httpRoute({
    method: "POST",
    path: "/dispatch-system",
    anonymous: true,
    systemDispatch: SYSTEM_DISPATCH,
    handler: async (c, deps) =>
      c.json(
        await deps.dispatch.write(
          "route-dispatch:write:system-only",
          { n: 21 },
          {
            as: "system",
            tenantId: TENANT_ID,
          },
        ),
      ),
  });
  r.httpRoute({
    method: "POST",
    path: "/dispatch-system-admin",
    anonymous: true,
    systemDispatch: {
      reason: "Test route that tries a handler for admins only",
      allow: ["route-dispatch:write:admin-only"],
    },
    handler: async (c, deps) =>
      c.json(
        await deps.dispatch.write(
          "route-dispatch:write:admin-only",
          {},
          {
            as: "system",
            tenantId: TENANT_ID,
          },
        ),
      ),
  });
  r.httpRoute({
    method: "POST",
    path: "/dispatch-session-anonymous",
    anonymous: true,
    handler: async (c, deps) =>
      c.json(await deps.dispatch.write("route-dispatch:write:admin-only", {}, { as: "session" })),
  });
  r.httpRoute({
    method: "POST",
    path: "/dispatch-session",
    anonymous: false,
    handler: async (c, deps) =>
      c.json(await deps.dispatch.write("route-dispatch:write:admin-only", {}, { as: "session" })),
  });
});

let stack: TestStack;

beforeAll(async () => {
  stack = await setupTestStack({ features: [feature] });
});

afterAll(async () => {
  await stack.cleanup();
});

describe("r.httpRoute deps.dispatch", () => {
  test("a listed handler runs in-process and stays closed over /api/write", async () => {
    const res = await stack.app.request("/dispatch-system", { method: "POST" });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ isSuccess: true, data: { doubled: 42 } });
    const http = await stack.http.writeErr(
      "route-dispatch:write:system-only",
      { n: 1 },
      TestUsers.admin,
    );
    expect(http.httpStatus).toBe(404);
  });

  test("a handler outside allow is refused even when it is open to every caller", async () => {
    const before = openWriteRuns;
    const res = await stack.app.request("/dispatch-system-unlisted", { method: "POST" });
    expect(res.status).toBe(500);
    expect(openWriteRuns).toBe(before);
  });

  test("a route without systemDispatch has no system caller", async () => {
    const res = await stack.app.request("/dispatch-system-no-optin", { method: "POST" });
    expect(res.status).toBe(500);
  });

  test("a listed handler that names only user roles still refuses the system caller", async () => {
    const res = await stack.app.request("/dispatch-system-admin", { method: "POST" });
    const body = (await res.json()) as { isSuccess: boolean; error?: { httpStatus?: number } };
    expect(body.isSuccess).toBe(false);
    expect(JSON.stringify(body)).toContain("access_denied");
  });

  test("session caller on an anonymous route is a programming error, not a silent anonymous call", async () => {
    const res = await stack.app.request("/dispatch-session-anonymous", { method: "POST" });
    expect(res.status).toBe(500);
  });

  test("session caller runs as the signed-in user", async () => {
    const token = await stack.jwt.sign(TestUsers.admin);
    const res = await stack.app.request("/dispatch-session", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(await res.json()).toMatchObject({ isSuccess: true, data: { ok: true } });
  });
});

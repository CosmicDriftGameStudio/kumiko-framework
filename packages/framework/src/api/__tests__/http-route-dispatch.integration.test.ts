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
  r.httpRoute({
    method: "POST",
    path: "/dispatch-system",
    anonymous: true,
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
  test("system caller writes in-process into a dispatchOnly handler", async () => {
    const res = await stack.app.request("/dispatch-system", { method: "POST" });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ isSuccess: true, data: { doubled: 42 } });
    const http = await stack.http.raw("POST", "/api/write", {
      type: "route-dispatch:write:system-only",
      payload: { n: 1 },
    });
    expect(http.status).not.toBe(200);
  });

  test("system caller is refused by a handler that names only user roles", async () => {
    const res = await stack.app.request("/dispatch-system-admin", { method: "POST" });
    expect(((await res.json()) as { isSuccess: boolean }).isSuccess).toBe(false);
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

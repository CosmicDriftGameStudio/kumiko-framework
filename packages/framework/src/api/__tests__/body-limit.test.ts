import { describe, expect, test } from "bun:test";
import { createRegistry, defineFeature } from "../../engine/index.ts";
import { BODY_LIMIT_OPT_OUT_PATHS, Routes } from "../api-constants.ts";
import { buildServer } from "../server.ts";
import { TEST_JWT_SECRET } from "./auth-stage.ts";

const blobFeature = defineFeature("blob", (r) => {
  for (const method of ["POST", "DELETE"] as const) {
    r.httpRoute({
      method,
      path: "/hooks/blob",
      anonymous: true,
      handler: async (c) => c.json({ length: (await c.req.text()).length }),
    });
  }
});

const buildApp = (maxRequestBytes?: number) =>
  buildServer({
    registry: createRegistry([blobFeature]),
    context: {},
    jwtSecret: TEST_JWT_SECRET,
    maxRequestBytes,
  }).app;

type App = ReturnType<typeof buildApp>;

async function statusOf(app: App, method: string, path: string, bytes: number): Promise<number> {
  const body = JSON.stringify({ body: "x".repeat(bytes) });
  const headers = { "Content-Type": "application/json", "Content-Length": String(body.length) };
  return (await app.request(path, { method, headers, body })).status;
}

const DEFAULT = undefined;
const OVER_DEFAULT = 2_000_000; // the default cap is 1 MiB

describe("request body limit", () => {
  // 401: the body passed the cap and reached the auth layer. That includes an upload to
  // /api/files that is larger than the JSON cap: the files router decides about it.
  test.each<[string, number | undefined, string, string, number, number]>([
    ["/api/write over the limit", 1024, "POST", "/api/write", 2048, 413],
    ["/api/write within the limit", 10_000, "POST", "/api/write", 100, 401],
    ["/api/stream over the limit", 1024, "POST", "/api/stream", 2048, 413],
    ["/api/stream within the limit", 10_000, "POST", "/api/stream", 100, 401],
    ["httpRoute POST outside /api over the limit", 1024, "POST", "/hooks/blob", 2048, 413],
    ["httpRoute POST outside /api within the limit", 1024, "POST", "/hooks/blob", 100, 200],
    ["httpRoute DELETE outside /api over the limit", 1024, "DELETE", "/hooks/blob", 2048, 413],
    ["httpRoute DELETE outside /api within the limit", 1024, "DELETE", "/hooks/blob", 100, 200],
    ["default limit, large body", DEFAULT, "POST", "/api/write", OVER_DEFAULT, 413],
    ["default limit, small body", DEFAULT, "POST", "/api/write", 500, 401],
    ["0 disables the cap", 0, "POST", "/api/write", 50_000, 401],
    ["/api/files has its own cap", 1024, "POST", "/api/files", 4096, 401],
    ["/api/files, default limit", DEFAULT, "POST", "/api/files", OVER_DEFAULT, 401],
  ])("%s", async (_case, maxRequestBytes, method, path, bytes, status) => {
    expect(await statusOf(buildApp(maxRequestBytes), method, path, bytes)).toBe(status);
  });

  test("a DELETE without a body passes", async () => {
    const res = await buildApp(1024).request("/hooks/blob", { method: "DELETE" });
    expect(res.status).toBe(200);
  });
});

// Only BODY_LIMIT_OPT_OUT_PATHS escapes the cap on /api/*; every other route has it without an
// entry in any list.
describe("the default covers every route", () => {
  test("the opt-out list is pinned: a new exception must touch this test", () => {
    expect([...BODY_LIMIT_OPT_OUT_PATHS]).toEqual([`/api${Routes.files}`]);
  });

  // Derived from Routes, so a new route is checked without touching this file. Routes that this
  // app never mounts under /api answer 413 too: the cap runs before Hono resolves a handler.
  const limitedPaths = Object.values(Routes)
    .map((route) => `/api${route}`)
    .filter((path) => !BODY_LIMIT_OPT_OUT_PATHS.has(path));

  test.each(limitedPaths)("POST %s answers 413 on an oversized body", async (path) => {
    expect(await statusOf(buildApp(), "POST", path, OVER_DEFAULT)).toBe(413);
  });

  test("a route mounted after buildServer inherits the default limit", async () => {
    const app = buildApp();
    app.post("/api/route-nobody-listed", async (c) => c.json({ ok: true }));

    expect(await statusOf(app, "POST", "/api/route-nobody-listed", OVER_DEFAULT)).toBe(413);
    // The small body reaches the auth guard: the 413 is the size cap, not an unreachable route.
    expect(await statusOf(app, "POST", "/api/route-nobody-listed", 10)).toBe(401);
  });
});

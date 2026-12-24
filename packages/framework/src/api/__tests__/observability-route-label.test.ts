// The http span and the request metric are labelled with the route pattern, never the raw path:
// path params can be secrets (heartbeat tokens) and every distinct id would be its own series.

import { describe, expect, test } from "bun:test";
import { createRecordingProvider } from "@cosmicdrift/kumiko-testing/helpers";
import { Hono, type MiddlewareHandler } from "hono";
import { registerStandardMetrics } from "../../observability/standard-metrics.ts";
import { observabilityMiddleware } from "../observability-middleware.ts";

const SECRET = "secret-token-123";

/** Sends the requests to an app under observation; `guard` runs before the routes. */
async function observe(requests: Request[], guard: MiddlewareHandler = (_c, next) => next()) {
  const { tracer, meter, spans, metricEvents } = createRecordingProvider();
  registerStandardMetrics(meter);
  const app = new Hono();
  app.use("/api/*", observabilityMiddleware({ tracer, meter }), guard);
  app.get("/api/x/:token", (c) => c.json({ ok: true }));
  app.get("/api/boom/:token", () => {
    throw new Error("handler exploded");
  });
  const mounted = new Hono();
  mounted.get("/heartbeat/:token", (c) => c.json({ ok: true }));
  app.route("/api", mounted);
  app.onError((_err, c) => c.json({ error: "boom" }, 500));

  const statuses: number[] = [];
  for (const request of requests) statuses.push((await app.request(request)).status);
  const labels = metricEvents.map((event) => event.labels?.["route"]).filter(Boolean);
  return {
    statuses,
    spans,
    metricRoutes: [...new Set(labels)],
    emitted: JSON.stringify({ spans, metricEvents }),
  };
}

const to = (path: string, method = "GET") => new Request(`http://localhost${path}`, { method });
const answers =
  (status: 401 | 429): MiddlewareHandler =>
  async (c) =>
    c.json({ error: "refused" }, status);

describe("observabilityMiddleware route label", () => {
  test.each<[string, Request, MiddlewareHandler | undefined, number, string]>([
    ["a param route", to(`/api/x/${SECRET}?token=${SECRET}`), undefined, 200, "GET /api/x/:token"],
    [
      "a route mounted under a prefix",
      to(`/api/heartbeat/${SECRET}`),
      undefined,
      200,
      "GET /api/heartbeat/:token",
    ],
    ["a method without route", to(`/api/x/${SECRET}`, "POST"), undefined, 404, "POST unmatched"],
    ["a throwing handler", to(`/api/boom/${SECRET}`), undefined, 500, "GET /api/boom/:token"],
    ["a 401 before the handler", to(`/api/x/${SECRET}`), answers(401), 401, "GET /api/x/:token"],
    ["a 429 before the handler", to(`/api/x/${SECRET}`), answers(429), 429, "GET /api/x/:token"],
  ])("%s carries the pattern", async (_case, request, guard, status, name) => {
    const { statuses, spans, metricRoutes, emitted } = await observe([request], guard);
    const [method, route] = name.split(" ");

    expect(statuses).toEqual([status]);
    expect(spans.map((span) => span.name)).toEqual([name]);
    expect(spans[0]?.attributes).toMatchObject({ "http.route": route, "http.method": method });
    expect(spans[0]?.attributes).not.toHaveProperty("http.target");
    expect(metricRoutes).toStrictEqual([route]);
    expect(emitted).not.toContain(SECRET);
  });

  test("two different unmatched paths share the single label unmatched", async () => {
    const paths = [to("/api/nope/qqq"), to("/api/other/zzz")];

    const { statuses, spans, metricRoutes, emitted } = await observe(paths);

    expect(statuses).toEqual([404, 404]);
    expect(spans.map((span) => span.name)).toEqual(["GET unmatched", "GET unmatched"]);
    expect(spans.map((span) => span.attributes["http.route"])).toStrictEqual([
      "unmatched",
      "unmatched",
    ]);
    expect(metricRoutes).toStrictEqual(["unmatched"]);
    expect(emitted).not.toMatch(/qqq|zzz/);
  });
});

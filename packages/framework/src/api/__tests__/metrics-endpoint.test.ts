import { describe, expect, test } from "bun:test";
import { createRegistry } from "../../engine/index.ts";
import { createNoopProvider, createPrometheusMeter } from "../../observability/index.ts";
import { buildServer } from "../server.ts";
import { bearer, TEST_JWT_SECRET } from "./auth-stage.ts";

const SCRAPE_TOKEN = "test-scrape-token-not-real";

type Metrics = Parameters<typeof buildServer>[0]["metrics"];

/** An app whose only instrument besides the framework's is a counter that stands at 3. */
function scrapedApp(metrics: Metrics, meter = createPrometheusMeter()) {
  meter.registerMetric({ name: "kumiko_test_total", type: "counter", description: "a probe" });
  meter.counter("kumiko_test_total").inc(3);
  return buildServer({
    registry: createRegistry([]),
    context: {},
    jwtSecret: TEST_JWT_SECRET,
    observability: { ...createNoopProvider(), meter },
    metrics,
  }).app;
}

describe("/metrics endpoint", () => {
  test.each<[string, Metrics, string, Record<string, string>, number]>([
    ["off unless the option is set", undefined, "/metrics", {}, 404],
    ["a token, no header", { token: SCRAPE_TOKEN }, "/metrics", {}, 401],
    ["a token, the wrong one", { token: SCRAPE_TOKEN }, "/metrics", bearer("wrong-token"), 401],
    ["a token, the right one", { token: SCRAPE_TOKEN }, "/metrics", bearer(SCRAPE_TOKEN), 200],
    ["a custom path", { path: "/internal/metrics" }, "/internal/metrics", {}, 200],
    ["the default path next to a custom one", { path: "/internal/metrics" }, "/metrics", {}, 404],
  ])("%s", async (_case, metrics, path, headers, status) => {
    expect((await scrapedApp(metrics).request(path, { headers })).status).toBe(status);
  });

  test("answers OpenMetrics text", async () => {
    const res = await scrapedApp({}).request("/metrics");

    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toMatch(/openmetrics-text/);
    const body = await res.text();
    expect(body).toContain("# HELP kumiko_test_total a probe");
    expect(body).toContain("# TYPE kumiko_test_total counter");
    expect(body).toContain("kumiko_test_total 3");
    expect(body).toMatch(/# EOF\n$/);
  });

  test("answers 503 when the meter has no snapshot()", async () => {
    const observability = createNoopProvider();
    observability.meter.registerMetric({ name: "kumiko_noop", type: "counter" });
    const { app } = buildServer({
      registry: createRegistry([]),
      context: {},
      jwtSecret: TEST_JWT_SECRET,
      observability,
      metrics: {},
    });

    const res = await app.request("/metrics");

    expect(res.status).toBe(503);
    expect(await res.text()).toContain("PrometheusMeter");
  });
});

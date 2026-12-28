// Route-level wiring that buildServer used to inline. Extracted so
// server.ts stays a composition-of-named-steps rather than 500 lines of
// branches. Every registrar takes the Hono app + whatever state it
// actually reads — no monolithic `options` parameter, because these
// helpers exist to make each step's dependencies visible at the call-site.

import type { Meter } from "@cosmicdrift/kumiko-types/observability";
import { Hono, type MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { DbConnection } from "../db/connection.ts";
import type { Lifecycle } from "../lifecycle/index.ts";
import type { PrometheusMeter } from "../observability/prometheus-meter.ts";
import { serializeOpenMetrics } from "../observability/prometheus-meter.ts";

import type { EventConsumer } from "../pipeline/event-dispatcher.ts";
import { BODY_LIMIT_OPT_OUT_PATHS, Routes } from "./api-constants.ts";
import {
  createReadinessProbe,
  dbPingCheck,
  dispatcherLagCheck,
  type ReadinessCheck,
  redisPingCheck,
} from "./readiness.ts";

// --- Body size limit ------------------------------------------------------

export const DEFAULT_MAX_REQUEST_BYTES = 1_048_576;

// Cap every /api/* request body by default — a new route needs no entry
// anywhere to be covered, it inherits the limit from being registered under
// /api at all. Routes with their own size contract (currently just uploads)
// opt out explicitly via BODY_LIMIT_OPT_OUT_PATHS in api-constants.ts;
// forgetting an opt-out entry only over-limits a route, forgetting to add a
// new route to an allowlist used to leave it unlimited — that inversion is
// the point. `maxBytes <= 0` disables the limit entirely — only useful when
// a reverse-proxy caps upstream or tests want raw passthrough.
export function registerBodyLimit(app: Hono, maxBytes: number): void {
  // skip: opt-out path — caller passed `maxBytes: 0`, so no middleware
  // is attached (upstream cap via reverse-proxy is expected). Not a bug
  // suppression, an intentional disable.
  if (maxBytes <= 0) return;
  const limit = bodyLimit({ maxSize: maxBytes });
  app.use("/api/*", async (c, next) => {
    if (BODY_LIMIT_OPT_OUT_PATHS.has(c.req.path)) return next();
    return limit(c, next);
  });
}

// registerBodyLimit only covers /api/*; signature routes outside it (webhook
// receivers, OAuth callbacks) read the raw body before verify() runs and so
// need the same cap on their own handler chain.
export function bodyLimitForRoutePath(
  path: string,
  maxBytes: number,
): readonly MiddlewareHandler[] {
  if (maxBytes <= 0 || path === "/api" || path.startsWith("/api/")) return [];
  return [bodyLimit({ maxSize: maxBytes })];
}

// --- /metrics (Prometheus scrape) -----------------------------------------

export type MetricsRouteOptions = {
  readonly token?: string;
  readonly path?: string;
};

// Timing-safe string compare — equal-length strings compare every byte
// regardless of where they diverge; different lengths return false without
// iterating. Prevents side-channel leaks on the Bearer-token check.
function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

// Type-guard: duck-types the meter on `snapshot()`. An alternative
// Prometheus-compatible meter (future OTLP bridge) works without an
// explicit union — if it exposes `snapshot()` it's serialisable.
export function isPrometheusMeter(m: Meter): m is PrometheusMeter {
  return typeof (m as { snapshot?: unknown }).snapshot === "function"; // @cast-boundary schema-walk
}

// Mount `/metrics` (or the caller-supplied path). Takes just the Meter —
// not the whole ObservabilityProvider — because that's the only field
// this route reads. Bearer-token optional — without one, scraping is
// open, fine for a private cluster.
export function registerMetricsRoute(app: Hono, meter: Meter, options: MetricsRouteOptions): void {
  const metricsPath = options.path ?? "/metrics";
  const expectedToken = options.token;
  app.get(metricsPath, async (c) => {
    if (expectedToken !== undefined) {
      const header = c.req.header("authorization") ?? "";
      const prefix = "Bearer ";
      if (!header.startsWith(prefix)) return c.text("unauthorized", 401);
      const provided = header.slice(prefix.length);
      if (!constantTimeEqual(provided, expectedToken)) return c.text("unauthorized", 401);
    }
    if (!isPrometheusMeter(meter)) {
      return c.text(
        "metrics endpoint requires a PrometheusMeter — wrap the observability provider around createPrometheusMeter()",
        503,
      );
    }
    const body = serializeOpenMetrics(meter);
    c.header("Content-Type", "application/openmetrics-text; version=1.0.0; charset=utf-8");
    return c.body(body);
  });
}

// Standalone fetch-handler serving only the scrape route — for HTTP-less
// processes (worker pods) that expose /metrics on their own port.
export function createMetricsApp(meter: Meter, options: MetricsRouteOptions): Hono {
  const app = new Hono();
  registerMetricsRoute(app, meter, options);
  return app;
}

// --- /version ---------------------------------------------------------------

// Anonymous endpoint that returns build-identity. Used by ops tooling
// (prod-version.sh) and the Telegram deploy notification so nobody needs
// kubectl + crictl on the master to see the deployed version.
//
// BUILD_VERSION + BUILD_TIME are passed through from the Dockerfile
// (ARG → ENV) — fall back to "dev" / "unknown" when built locally
// without build-args.
export function registerVersionRoute(app: Hono): void {
  const version = process.env["BUILD_VERSION"] ?? "dev";
  const buildTime = process.env["BUILD_TIME"] ?? "unknown";
  app.get(Routes.version, (c) =>
    c.json({
      version,
      buildTime,
    }),
  );
}

// --- /health + /health/ready ----------------------------------------------

// Readiness is one concept — what to check (db/redis/consumers) AND how
// to run the probe (timeout, lag-threshold). Keep the pair grouped so
// callers see "this is my readiness setup" as a single struct, not as
// four half-related top-level fields.
export type HealthRoutesOptions = {
  readonly lifecycle?: Lifecycle;
  readonly readiness?: {
    readonly db?: DbConnection;
    readonly redis?: import("ioredis").Redis;
    readonly consumers?: readonly EventConsumer[];
    readonly timeoutMs?: number;
    // Opt-in dispatcher-lag gate. Off by default — a default threshold
    // would false-503 small deployments that legitimately lag during
    // bursts. Requires `db` + `consumers` to be set too; otherwise silently
    // skipped (nothing to diff against).
    readonly maxDispatcherLag?: bigint;
  };
};

// Mount both health probes:
//   /health — always, trivial 200 with `{status:"ok"}` (liveness)
//   /health/ready — only when a lifecycle is wired. Short-circuits to
//                   503 during drain; otherwise runs dependency checks
//                   (DB/Redis/Dispatcher-lag) in parallel with a per-check
//                   timeout. A lone Redis failure answers 200 "degraded".
export function registerHealthRoutes(app: Hono, options: HealthRoutesOptions): void {
  app.get(Routes.health, (c) => c.json({ status: "ok" }));

  // skip: no lifecycle wired → /health/ready stays absent by design.
  // Without lifecycle we'd have no way to flip the probe to 503 on
  // drain — `/health` alone is enough for a test/dev process.
  if (!options.lifecycle) return;
  const lifecycle = options.lifecycle;
  const readiness = options.readiness;

  const readinessChecks: ReadinessCheck[] = [];
  if (readiness?.db) readinessChecks.push(dbPingCheck(readiness.db));
  if (readiness?.redis) readinessChecks.push(redisPingCheck(readiness.redis));
  if (
    readiness?.maxDispatcherLag !== undefined &&
    readiness.db &&
    readiness.consumers &&
    readiness.consumers.length > 0
  ) {
    readinessChecks.push(
      dispatcherLagCheck(
        readiness.db,
        readiness.consumers.map((c) => c.name),
        readiness.maxDispatcherLag,
      ),
    );
  }
  const probe = createReadinessProbe(readinessChecks, { timeoutMs: readiness?.timeoutMs });

  app.get(Routes.healthReady, async (c) => {
    const state = lifecycle.state();
    if (state !== "ready") {
      return c.json({ status: "not_ready", state, uptimeSec: lifecycle.uptimeSec() }, 503);
    }
    const result = await probe();
    const readyStatus = result.degraded ? "degraded" : "ready";
    return c.json(
      {
        status: result.ok ? readyStatus : "not_ready",
        state,
        uptimeSec: lifecycle.uptimeSec(),
        checks: result.checks,
      },
      result.ok ? 200 : 503,
    );
  });
}

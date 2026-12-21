import type { Meter, MetricDefinition } from "./types/index.ts";

// Framework-level metrics registered automatically at boot. Names match the
// Prometheus + OTel-friendly shape documented in observability-naming.md.
// Feature code never emits these — the Framework wires them from the HTTP
// middleware, dispatcher, and DB wrapper.

export const STANDARD_METRIC_DEFS: readonly MetricDefinition[] = [
  {
    name: "kumiko_rate_limit_fail_open_total",
    type: "counter",
    description: "Requests let through because the rate-limit backend (Redis) failed.",
    labels: ["label"],
  },
  {
    name: "kumiko_http_requests_total",
    type: "counter",
    description: "HTTP requests counted by route, method, and status.",
    labels: ["route", "method", "status"],
  },
  {
    name: "kumiko_http_request_duration_seconds",
    type: "histogram",
    description: "HTTP request latency in seconds.",
    labels: ["route", "method"],
    buckets: [0.005, 0.01, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
  },
  // MCP route. Names are an infra contract (alarms are written against them);
  // `tool` comes from the tool catalog only, never from client input.
  {
    name: "kumiko_mcp_calls_total",
    type: "counter",
    description: "MCP requests by JSON-RPC method, tool and outcome.",
    labels: ["method", "tool", "outcome"],
  },
  {
    name: "kumiko_mcp_audit_write_failures_total",
    type: "counter",
    description: "Token access-log writes that failed (the call itself was not affected).",
    labels: ["kind"],
  },
  {
    name: "kumiko_mcp_call_duration_seconds",
    type: "histogram",
    description: "MCP request latency in seconds.",
    labels: ["method"],
    buckets: [0.005, 0.01, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30],
  },
  {
    name: "kumiko_dispatcher_handler_duration_seconds",
    type: "histogram",
    description: "Dispatcher handler latency in seconds.",
    labels: ["handler", "success", "outcome"],
    buckets: [0.001, 0.005, 0.01, 0.05, 0.1, 0.5, 1, 5],
  },
  {
    name: "kumiko_dispatcher_handler_errors_total",
    type: "counter",
    description: "Dispatcher handler errors by class.",
    labels: ["handler", "error_class"],
  },
  {
    name: "kumiko_db_query_duration_seconds",
    type: "histogram",
    description: "DB query latency in seconds.",
    labels: ["operation", "table"],
    buckets: [0.0005, 0.001, 0.005, 0.01, 0.05, 0.1, 0.5, 1],
  },
  // Projection-rebuild duration. Only emitted when a rebuild runs (ops-op),
  // not continuously. Lag metric (continuous, live projections) is skipped
  // for now — apply is synchronous, so lag is definitionally 0; a meaningful
  // lag counter lands with async-apply in a future sprint.
  {
    name: "kumiko_projection_rebuild_duration_seconds",
    type: "histogram",
    description: "Duration of a full projection rebuild in seconds.",
    labels: ["projection", "success"],
    buckets: [0.01, 0.05, 0.1, 0.5, 1, 5, 30, 120, 600],
  },
  {
    name: "kumiko_projection_rebuild_events_total",
    type: "counter",
    description: "Events replayed during a projection rebuild.",
    labels: ["projection"],
  },
  {
    name: "kumiko_projection_rebuild_events_skipped_total",
    type: "counter",
    description:
      "Events quarantined into kumiko_rebuild_dead_letters during a rebuild; alert on any increase.",
    labels: ["projection"],
  },
  {
    name: "kumiko_projection_rebuild_rereplays_total",
    type: "counter",
    description:
      "Rebuilds that found an event committed late below the cursor and re-replayed the whole log under the fence; frequent increases mean long-running writers on the source events.",
    labels: ["projection"],
  },
  // Event-dispatcher per-consumer metrics. Lag is the primary ops signal:
  // how many events sit between the consumer's cursor and events-head.
  // A growing lag means the consumer can't keep up; zero means fully caught up.
  // instance_id labels each shard: SHARED_INSTANCE_SENTINEL for shared
  // consumers (one cursor globally), or the process-local instanceId for
  // per-instance consumers (one cursor per dispatcher). Without this,
  // Prometheus collapses per-instance shards into last-writer-wins and
  // per-instance lag is invisible to alerting.
  {
    name: "kumiko_event_consumer_lag_events",
    type: "gauge",
    description: "Number of events between the consumer's cursor and the events head.",
    labels: ["consumer", "instance_id"],
  },
  {
    name: "kumiko_event_consumer_pending_gaps",
    type: "gauge",
    description:
      "Number of unresolved id ranges below the consumer's cursor (ids not yet visible or proven rolled back).",
    labels: ["consumer", "instance_id"],
  },
  {
    name: "kumiko_event_consumer_events_processed_total",
    type: "counter",
    description: "Events successfully delivered to a consumer.",
    labels: ["consumer", "instance_id"],
  },
  {
    name: "kumiko_event_consumer_events_failed_total",
    type: "counter",
    description:
      "Event deliveries that threw. Repeated failures on the same event lead to dead-letter.",
    labels: ["consumer", "instance_id"],
  },
  // Fires once per (consumer, instance) transition into "stuck dead" —
  // the rearm-cooldown/rearm-budget in event-dispatcher-delivery.ts gave up
  // and the consumer now needs an operator (restartConsumer()) to recover.
  // Without this, "dead + auto-rearm exhausted" is only visible via a
  // getConsumerState poll — ops has no push signal that a consumer crossed
  // from "will self-heal" to "needs a human". Deliberately a counter, not a
  // gauge: emitted once per transition (event-dispatcher.ts tracks which
  // consumers already fired this), not once per still-dead poll pass.
  {
    name: "kumiko_event_consumer_rearm_exhausted_total",
    type: "counter",
    description: "Consumer transitioned to dead with its auto-rearm budget exhausted.",
    labels: ["consumer", "instance_id"],
  },
  // An idle-gated consumer turn opens no events.consumer.pass span (the lock-free
  // pre-check proves there is nothing to do), so this counter is the only trace of
  // per-tick pass frequency for consumers that are idle or disabled.
  {
    name: "kumiko_event_consumer_pass_skipped_total",
    type: "counter",
    description:
      "Consumer turns skipped before opening a pass span because the idle pre-check proved nothing to deliver.",
    labels: ["consumer", "instance_id", "reason"],
  },
  // LISTEN-subscription health. 1 = active, 0 = dropped. Drops to 0 while
  // the dispatcher is running signal that delivery latency has regressed
  // from sub-millisecond (LISTEN) to pollIntervalMs (timer fallback); ops
  // should look at it the moment downstream latency SLOs start slipping.
  {
    name: "kumiko_event_dispatcher_listen_connected",
    type: "gauge",
    description:
      "1 if the event-dispatcher holds an active PG LISTEN subscription on the events channel, 0 otherwise.",
    labels: [],
  },
  // BullMQ backlog per lane + state (waiting/active/delayed/failed/…). Only
  // the process that owns a lane's consumerLane polls it (job-runner.ts
  // start()) — the count is a global Redis-backed value, no per-instance
  // label needed. A growing "waiting" count means the lane's worker can't
  // keep up with dispatch; "failed" trending up means jobs are erroring
  // silently. Motivated by apps that run every job on the "api" lane
  // (no dedicated worker consumer) — fanout/reconcile jobs then share
  // Redis-queue capacity with request-handling, and contention is
  // otherwise invisible until requests slow down.
  {
    name: "kumiko_job_queue_depth",
    type: "gauge",
    description: "BullMQ job counts per lane and state.",
    labels: ["lane", "state"],
  },
  // Dead-man for in-process jobs: the k8s CronJob alerts never fire for them
  // (no CronJob object exists), and a gauge the job itself sets freezes on its
  // last value when the job dies, so neither `absent()` nor a threshold
  // catches a silently stopped cron. This one is stamped by the runner, so
  // `time() - kumiko_job_last_success_timestamp_seconds{job="…"} > interval`
  // is a true liveness check. Absent until the first success after a restart —
  // see docs/reference/job-liveness-metric.md for the `for:` that implies.
  {
    name: "kumiko_job_last_success_timestamp_seconds",
    type: "gauge",
    description: "Unix timestamp of the last successful run, per registered job.",
    labels: ["job"],
  },
  // Every escape-hatch use counts here, including the ones the audit sink
  // dedups away: a system cron firing every minute writes one audit event per
  // process, so this counter is the only record of how often it ran.
  {
    name: "kumiko_escape_hatch_uses_total",
    type: "counter",
    description:
      "Escape-hatch uses by handler and kind, whether or not an audit event was written.",
    labels: ["handler", "kind"],
  },
] as const;

export function registerStandardMetrics(meter: Meter): void {
  for (const def of STANDARD_METRIC_DEFS) {
    // Guard: if already registered (e.g. buildServer called twice with the
    // same meter instance — rare outside of hot-reload scenarios), skip.
    if (meter.definitions().has(def.name)) continue;
    meter.registerMetric(def);
  }
}

// Emit helpers — read-only surface for Auto-Instrumentation call sites.
// Using these instead of raw meter.counter("...").inc() keeps the metric
// names centralised.

export function emitHttpRequest(
  meter: Meter,
  labels: { readonly route: string; readonly method: string; readonly status: number },
  durationSeconds: number,
): void {
  meter.counter("kumiko_http_requests_total").inc(1, {
    route: labels.route,
    method: labels.method,
    status: String(labels.status),
  });
  meter
    .histogram("kumiko_http_request_duration_seconds")
    .observe(durationSeconds, { route: labels.route, method: labels.method });
}

export function emitDispatcherHandler(
  meter: Meter,
  labels: {
    readonly handler: string;
    readonly success: boolean;
    /** completed = drained normally; aborted = consumer walked away (SSE). */
    readonly outcome?: "completed" | "aborted";
  },
  durationSeconds: number,
): void {
  meter.histogram("kumiko_dispatcher_handler_duration_seconds").observe(durationSeconds, {
    handler: labels.handler,
    success: String(labels.success),
    outcome: labels.outcome ?? "completed",
  });
}

export function emitDispatcherError(
  meter: Meter,
  labels: { readonly handler: string; readonly errorClass: string },
): void {
  meter.counter("kumiko_dispatcher_handler_errors_total").inc(1, {
    handler: labels.handler,
    error_class: labels.errorClass,
  });
}

export function emitDbQuery(
  meter: Meter,
  labels: { readonly operation: string; readonly table: string },
  durationSeconds: number,
): void {
  meter.histogram("kumiko_db_query_duration_seconds").observe(durationSeconds, {
    operation: labels.operation,
    table: labels.table,
  });
}

export function emitProjectionRebuild(
  meter: Meter,
  labels: { readonly projection: string; readonly success: boolean },
  durationSeconds: number,
  eventsReplayed: number,
  eventsSkipped = 0,
): void {
  meter.histogram("kumiko_projection_rebuild_duration_seconds").observe(durationSeconds, {
    projection: labels.projection,
    success: String(labels.success),
  });
  meter
    .counter("kumiko_projection_rebuild_events_total")
    .inc(eventsReplayed, { projection: labels.projection });
  meter
    .counter("kumiko_projection_rebuild_events_skipped_total")
    .inc(eventsSkipped, { projection: labels.projection });
}

export function emitProjectionRebuildRereplay(meter: Meter, projection: string): void {
  meter.counter("kumiko_projection_rebuild_rereplays_total").inc(1, { projection });
}

// Per-shard consumer labels. `instance_id` is the reserved sentinel
// (SHARED_INSTANCE_SENTINEL) for shared-delivery consumers, and the
// concrete dispatcher-instanceId for per-instance shards. Labelling by
// both keeps Prometheus series distinct across instances so per-instance
// lag is visible — without it, scraped gauges collapse last-writer-wins
// and a single slow shard is invisible to alerting.
export function emitEventConsumerLag(
  meter: Meter,
  labels: { readonly consumer: string; readonly instanceId: string },
  lagEvents: number,
): void {
  meter.gauge("kumiko_event_consumer_lag_events").set(lagEvents, {
    consumer: labels.consumer,
    instance_id: labels.instanceId,
  });
}

export function emitEventConsumerPendingGaps(
  meter: Meter,
  labels: { readonly consumer: string; readonly instanceId: string },
  gapRanges: number,
): void {
  meter.gauge("kumiko_event_consumer_pending_gaps").set(gapRanges, {
    consumer: labels.consumer,
    instance_id: labels.instanceId,
  });
}

// Caller (event-dispatcher.ts) is responsible for calling this exactly
// once per (consumer, instanceId) transition into exhausted-dead — not
// once per poll pass while it stays dead.
export function emitRateLimitFailOpen(meter: Meter, label: string): void {
  meter.counter("kumiko_rate_limit_fail_open_total").inc(1, { label });
}

export function emitEventConsumerRearmExhausted(
  meter: Meter,
  labels: { readonly consumer: string; readonly instanceId: string },
): void {
  meter.counter("kumiko_event_consumer_rearm_exhausted_total").inc(1, {
    consumer: labels.consumer,
    instance_id: labels.instanceId,
  });
}

export function emitEventConsumerPassSkipped(
  meter: Meter,
  labels: { readonly consumer: string; readonly instanceId: string },
  reason: "idle",
): void {
  meter.counter("kumiko_event_consumer_pass_skipped_total").inc(1, {
    consumer: labels.consumer,
    instance_id: labels.instanceId,
    reason,
  });
}

export function emitEventDispatcherListenConnected(meter: Meter, connected: boolean): void {
  meter.gauge("kumiko_event_dispatcher_listen_connected").set(connected ? 1 : 0);
}

export function emitEventConsumerPassOutcome(
  meter: Meter,
  labels: { readonly consumer: string; readonly instanceId: string },
  processed: number,
  failed: number,
): void {
  if (processed > 0) {
    meter.counter("kumiko_event_consumer_events_processed_total").inc(processed, {
      consumer: labels.consumer,
      instance_id: labels.instanceId,
    });
  }
  if (failed > 0) {
    meter.counter("kumiko_event_consumer_events_failed_total").inc(failed, {
      consumer: labels.consumer,
      instance_id: labels.instanceId,
    });
  }
}

// counts: BullMQ's Queue.getJobCounts() result, filtered by the caller to
// backlog-relevant states (waiting/prioritized/active/delayed/failed/paused) —
// "completed" grows unboundedly without removeOnComplete and would make the gauge series
// monotonically increasing, useless as a backlog signal.
export function emitJobQueueDepth(
  meter: Meter,
  lane: string,
  counts: Readonly<Record<string, number>>,
): void {
  for (const [state, count] of Object.entries(counts)) {
    meter.gauge("kumiko_job_queue_depth").set(count, { lane, state });
  }
}

// `job` is the registry-declared job name — handleJob rejects an unknown name
// before it can reach here, so the label set is bounded by the app's r.job
// registrations and carries no tenant or user input.
export function emitJobLastSuccess(meter: Meter, job: string): void {
  meter.gauge("kumiko_job_last_success_timestamp_seconds").set(Date.now() / 1000, { job });
}

// `handler` is a registry-declared handler/job name, `kind` a closed union —
// no tenant or user input reaches the label set.
export function emitEscapeHatchUse(meter: Meter, handler: string, kind: string): void {
  meter.counter("kumiko_escape_hatch_uses_total").inc(1, { handler, kind });
}

export const MCP_OUTCOMES = [
  "ok",
  "tool_error",
  "invalid",
  "unknown_tool",
  "denied",
  "feature_disabled",
  "timeout",
  "error",
] as const;
export type McpOutcome = (typeof MCP_OUTCOMES)[number];

// `tool` is "" for methods that call no tool (initialize, tools/list, ...).
export function emitMcpCall(
  meter: Meter,
  labels: { readonly method: string; readonly tool: string; readonly outcome: McpOutcome },
  durationSeconds: number,
): void {
  meter.counter("kumiko_mcp_calls_total").inc(1, labels);
  meter.histogram("kumiko_mcp_call_duration_seconds").observe(durationSeconds, {
    method: labels.method,
  });
}

// `kind` is "access" or "rejection"; a rising count means the access log is going blind.
export function emitMcpAuditWriteFailure(meter: Meter, kind: "access" | "rejection"): void {
  meter.counter("kumiko_mcp_audit_write_failures_total").inc(1, { kind });
}

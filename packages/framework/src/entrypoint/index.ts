// Canonical entrypoint factories for the three deploy shapes:
//
//   - `createApiEntrypoint` — HTTP + SSE receiver. Does NOT start the
//     event-dispatcher or job-runner. One or more instances behind a load
//     balancer handle user requests.
//   - `createWorkerEntrypoint` — Event-dispatcher + job-runner, no HTTP.
//     Single instance (or few, SKIP LOCKED serialises them) drains events
//     post-commit and runs scheduled/triggered jobs.
//   - `createAllInOneEntrypoint` — both in one process. Convenient for
//     dev, samples, single-tenant self-hosts; NOT recommended for scaled
//     prod deploys because CPU-intensive jobs would block request
//     handling.
//
// Each factory returns a unified `{ lifecycle, start, stop }` so `main.ts`
// wiring stays identical regardless of mode:
//
//   const entry = createApiEntrypoint(opts);
//   attachSignalHandlers(entry.lifecycle);
//   await entry.start();
//   serve({
//     fetch: (req, server) => entry.app.fetch(req, server.requestIP(req)?.address),
//     port: 3000,
//   });
//
// `entry.app.fetch` alone (without the 2nd arg) loses the caller's real
// socket address — the client-ip resolver then sees no env, falls back to
// "unknown", and every caller shares one IP-keyed rate-limit bucket (see
// api/client-ip.ts). @cosmicdrift/kumiko-server-runtime's
// `buildBunServeOptions(port, entry.app.fetch)` wires this same pattern
// plus the SSE-safe idleTimeout default, for consumers that already
// depend on that package.
//
// The `lifecycle` handle drives graceful-shutdown LIFO; the framework
// registers its own shutdown hooks (eventDispatcher.stop, jobRunner.stop)
// in the order they were built.
//
// SSE fanout across processes (split api/worker deploy, replicas > 1):
// buildServer's default sseBroker is Redis-backed whenever REDIS_URL is
// set — a push on the worker's dispatcher reaches clients
// connected to any API instance via Redis Pub/Sub, no per-instance
// cursor needed. Without REDIS_URL, the in-memory broker still only
// reaches clients on the same process.

import type { RunIn } from "@cosmicdrift/kumiko-types/config";
import type { Hono } from "hono";
import type { AuthRoutesConfig } from "../api/auth-routes.ts";
import type { JwtHelper } from "../api/jwt.ts";
import type { KumikoServer, ServerOptions } from "../api/server.ts";
import { buildServer } from "../api/server.ts";
import { withFileProviderResolver } from "../api/server-wiring.ts";
import type { SseBroker } from "../api/sse-broker.ts";
import { runStartChecks } from "../engine/start-checks.ts";
import type { AppContext, JobRunIn, Registry } from "../engine/types/index.ts";

import type { JobRunner } from "../jobs/job-runner.ts";
import { createJobRunner } from "../jobs/job-runner.ts";
import type { Lifecycle } from "../lifecycle/index.ts";
import { createLifecycle } from "../lifecycle/index.ts";
import type { ObservabilityProvider } from "../observability/index.ts";
import { createNoopProvider } from "../observability/index.ts";
import type { Dispatcher, DispatcherOptions } from "../pipeline/dispatcher.ts";
import { dispatcherToWriteRef } from "../pipeline/dispatcher.ts";
import type { EventDispatcher } from "../pipeline/index.ts";

import type { LifecycleHooks } from "../pipeline/lifecycle-pipeline.ts";
import { resolveCacheSyncBus } from "../redis/cache-sync-bus.ts";
import type {
  AllInOneEntrypointOptions,
  BaseEntrypointOptions,
  JobsBlock,
  WorkerEntrypointOptions,
} from "./internals.ts";
import { assertEntrypointRowLevelSecurityMode } from "./row-level-security-mode-check.ts";

// Shared fields across all three modes. A caller that swaps between
// modes can reuse the same options object.
export type EntrypointStopOptions = {
  // Overrides the lifecycle's default drain budget (40 s); a shared app waiting for long jobs raises it.
  readonly drainTimeoutMs?: number;
};

export type ApiEntrypointOptions = BaseEntrypointOptions & {
  readonly auth?: AuthRoutesConfig;
  readonly anonymousAccess?: ServerOptions["anonymousAccess"];
  readonly sseBroker?: SseBroker;
  readonly rateLimit?: ServerOptions["rateLimit"];
  readonly maxRequestBytes?: ServerOptions["maxRequestBytes"];
  readonly readiness?: ServerOptions["readiness"];
  readonly metrics?: ServerOptions["metrics"];
  readonly extraRoutes?: ServerOptions["extraRoutes"];
  // Job-enqueue surface for the API process. Required whenever the registry
  // defines event-triggered jobs: the job-trigger event consumer enqueues
  // event-triggered jobs — without a jobRunner the enqueue silently drops.
  //
  // `runLocalJobs: true` additionally starts a BullMQ worker for the "api"
  // lane inside this API process. Only useful for short, CPU-light jobs —
  // a long-running handler on the API lane will starve request handlers.
  readonly jobs?: JobsBlock & {
    readonly runLocalJobs?: boolean;
  };
  // Event-dispatcher inside the API process — the MSP analog to
  // `jobs.runLocalJobs`. Single-container deployments (runProdApp) have no
  // worker process; without `runLocal: true` their multiStreamProjections
  // NEVER apply (the read-side silently stays empty — 2026-06-11 incident).
  // processLane becomes "both" so worker-lane MSPs run here too.
  // Deployments with a dedicated worker keep this unset.
  readonly eventDispatcher?: ServerOptions["eventDispatcher"] & {
    readonly runLocal?: boolean;
  };
  readonly trustedProxyHops?: ServerOptions["trustedProxyHops"];
  readonly errorDocs?: ServerOptions["errorDocs"];
};
export type ApiEntrypoint = {
  readonly app: Hono;
  readonly jwt: JwtHelper;
  readonly sseBroker: SseBroker;
  readonly lifecycle: Lifecycle;
  readonly observability: ObservabilityProvider;
  // Command-dispatcher behind /api/* — for writes outside the HTTP
  // pipeline (provider-webhook routes, see KumikoServer.dispatcher).
  readonly dispatcher: Dispatcher;
  // AppContext after buildServer wired it, incl. the file-provider resolver.
  readonly context: AppContext;
  // Same instance as the dispatcher behind /api/*, for seed dispatchers outside the HTTP pipeline.
  readonly lifecycleHooks: LifecycleHooks;
  // Set when `eventDispatcher.runLocal: true` built a local poller —
  // single-container mode. Undefined for API-only processes.
  readonly eventDispatcher?: EventDispatcher;
  readonly mode: "api";
  // Starts the local BullMQ worker (runLocalJobs) and the local
  // event-dispatcher (eventDispatcher.runLocal) when configured;
  // no-op otherwise. Uniform call-site so `main.ts` doesn't branch on mode.
  start(): Promise<void>;
  stop(options?: EntrypointStopOptions): Promise<void>;
};

export type WorkerEntrypoint = {
  readonly lifecycle: Lifecycle;
  readonly eventDispatcher: EventDispatcher;
  readonly jobRunner: JobRunner;
  readonly observability: ObservabilityProvider;
  readonly context: AppContext;
  // Same dispatcher the API process exposes. App-wired background
  // components that need the dispatcher directly (not JobContext.write)
  // still persist through it.
  readonly dispatcher: Dispatcher;
  readonly mode: "worker";
  // Starts event-dispatcher poll + BullMQ worker. SIGTERM triggers
  // `lifecycle.drain()`, which stops both via registered hooks.
  start(): Promise<void>;
  stop(options?: EntrypointStopOptions): Promise<void>;
};

export type AllInOneEntrypoint = Omit<ApiEntrypoint, "mode"> &
  Omit<WorkerEntrypoint, "mode"> & {
    readonly mode: "all-in-one";
  };

// --- Shared builders ------------------------------------------------------

// Merge an internally-built jobRunner into the caller's dispatcherOptions
// so the job-trigger event consumer enqueues event-triggered jobs through it.
//
// Caller-supplied `dispatcherOptions.jobRunner` wins (tests sometimes
// inject a mock runner directly).
function mergeDispatcherOptions(
  caller: Omit<DispatcherOptions, "lifecycle"> | undefined,
  jobRunner: JobRunner | undefined,
): Omit<DispatcherOptions, "lifecycle"> | undefined {
  if (!jobRunner || caller?.jobRunner) return caller;
  return { ...(caller ?? {}), jobRunner };
}

// The steps all three factories start with. `runnerHost` is what a JobRunner of this process
// is built against.
function prepareEntrypoint<T extends BaseEntrypointOptions>(options: T) {
  assertEntrypointRowLevelSecurityMode(options.context, options.rowLevelSecurity);
  const lifecycle = options.lifecycle ?? createLifecycle({ startReady: true });
  // Only for the job-runner's context — buildServer gets the caller's original
  // `options.observability` since it derives `shouldWrapRedis` from whether that was set.
  const observability = options.observability ?? createNoopProvider();

  // One bus per process, decided before the file-provider resolver is built so
  // the resolver subscribes to it; buildServer then receives it explicitly and
  // does not create a second one.
  const { bus, owned } = resolveCacheSyncBus(options.dispatcherOptions?.cacheSync);
  if (owned) {
    lifecycle.registerShutdownHook("cacheSync", async () => {
      await owned.close();
    });
  }
  const context = withFileProviderResolver(options.registry, options.context, bus);
  const serverOptions: T = {
    ...options,
    context,
    dispatcherOptions: { ...options.dispatcherOptions, cacheSync: bus ?? null },
  };

  // Same source of truth as buildServer's contextWithObservability (api/server.ts) — job
  // handlers reading ctx.services.effectiveFeatures should see the same resolver as command
  // handlers, not just dispatcherOptions.
  const effectiveFeatures = options.dispatcherOptions?.effectiveFeatures;
  const jobContext: AppContext = {
    ...context,
    ...(effectiveFeatures && { effectiveFeatures }),
    tracer: observability.tracer,
    meter: observability.meter,
  };
  const runnerHost = { registry: options.registry, context: jobContext, lifecycle };
  return { lifecycle, serverOptions, runnerHost };
}

// The ServerOptions every mode passes on. `jobRunner`, when present, is merged into
// dispatcherOptions so the command-dispatcher can fire event-triggered jobs.
function sharedServerOptions(
  opts: ApiEntrypointOptions | WorkerEntrypointOptions,
  lifecycle: Lifecycle,
  jobRunner: JobRunner | undefined,
) {
  return {
    registry: opts.registry,
    context: opts.context,
    jwtSecret: opts.jwtSecret,
    lifecycle,
    instanceId: opts.instanceId,
    sseBroker: opts.sseBroker,
    observability: opts.observability,
    dispatcherOptions: mergeDispatcherOptions(opts.dispatcherOptions, jobRunner),
    systemHooks: opts.systemHooks,
    eventDedup: opts.eventDedup,
  };
}

// AllInOneEntrypointOptions extends ApiEntrypointOptions, so structural
// subtyping makes the all-in-one path a valid caller without an explicit
// union. `eventDispatcher` lets API-mode slam `{disabled:true}` while
// All-in-one passes the caller's real config through.
function buildApiServer(
  opts: ApiEntrypointOptions,
  wiring: {
    readonly lifecycle: Lifecycle;
    readonly eventDispatcher: ServerOptions["eventDispatcher"] | undefined;
    readonly jobRunner: JobRunner | undefined;
    readonly processLane: RunIn;
  },
): KumikoServer {
  return buildServer({
    ...sharedServerOptions(opts, wiring.lifecycle, wiring.jobRunner),
    processLane: wiring.processLane,
    jwtIssuer: opts.jwtIssuer,
    auth: opts.auth,
    trustedProxyHops: opts.trustedProxyHops,
    errorDocs: opts.errorDocs,
    anonymousAccess: opts.anonymousAccess,
    rateLimit: opts.rateLimit,
    maxRequestBytes: opts.maxRequestBytes,
    readiness: opts.readiness,
    metrics: opts.metrics,
    extraRoutes: opts.extraRoutes,
    eventDispatcher: wiring.eventDispatcher,
  });
}

// Build a lane-scoped JobRunner AND register its stop-hook on the lifecycle.
// Hook order (LIFO): buildServer registers the dispatcher hook after this one,
// so the dispatcher stops first. Events a draining job still appends stay in
// the log until another process or the next start delivers them.
//
// `consumerLane` = "api" | "worker" starts a BullMQ worker for that lane's
// queue plus cron/boot scheduling for lane-matching jobs. `undefined`
// builds an enqueuer-only runner: holds queue-clients for both lanes so
// dispatch()/handleEvent() route per jobDef.runIn, but starts no local
// consumer. Used by the API process when `runLocalJobs` is false.
function buildJobRunnerWithHook(
  host: {
    readonly registry: Registry;
    readonly context: AppContext;
    readonly lifecycle: Lifecycle;
  },
  jobs: JobsBlock,
  consumerLane: JobRunIn | undefined,
  hookName = "jobRunner",
): JobRunner {
  const jobRunner = createJobRunner({
    registry: host.registry,
    context: host.context,
    redisUrl: jobs.redisUrl,
    consumerLane,
    queueNamePrefix: jobs.queueNamePrefix,
    redisNamespace: jobs.redisNamespace,
    maintenanceWindow: jobs.maintenanceWindow,
    getActiveTenantIds: jobs.getActiveTenantIds,
    onJobStart: jobs.onJobStart,
    onJobComplete: jobs.onJobComplete,
    onJobFailed: jobs.onJobFailed,
    onJobDeferred: jobs.onJobDeferred,
    onJobQueued: jobs.onJobQueued,
    onJobDropped: jobs.onJobDropped,
  });
  host.lifecycle.registerShutdownHook(hookName, async () => {
    await jobRunner.stop();
  });
  return jobRunner;
}

// Before the lifecycle drain, not as a hook: runner hooks drain one after another, and every other
// hook (cache sync, brokers) would otherwise run first, leaving a window in which a lane still
// fetches new jobs after SIGTERM.
async function drainEntrypoint(
  lifecycle: Lifecycle,
  runners: readonly JobRunner[],
  stopOptions: EntrypointStopOptions | undefined,
): Promise<void> {
  await Promise.all(runners.map((runner) => runner.stopConsuming?.()));
  await lifecycle.drain(
    stopOptions?.drainTimeoutMs !== undefined ? { timeoutMs: stopOptions.drainTimeoutMs } : {},
  );
}

// A worker-shaped process with no consumers (no SSE, no search adapter,
// no MSPs) has nothing to drain — that's a caller-config bug, not a
// usable process shape. Fail loud so ops sees it before prod takes
// traffic from an API that enqueues events nobody consumes.
function requireDispatcher(server: KumikoServer, mode: string): EventDispatcher {
  if (!server.eventDispatcher) {
    throw new Error(
      `[entrypoint] ${mode} mode requires at least one event consumer (SSE broker, search adapter, or r.multiStreamProjection)`,
    );
  }
  return server.eventDispatcher;
}

// --- API entrypoint -------------------------------------------------------

// Boot-validation — fail loud before traffic arrives:
//   (a) Any jobs declared + no jobs-block → command-dispatcher would
//       silently drop every event-triggered enqueue. Fix: add jobs:
//       { redisUrl } so the API holds lane-queue-clients.
//   (b) A job with runIn="api" + runLocalJobs !== true → the API
//       process is the ONLY container that can consume "api"-lane
//       queues (workers only consume "worker"). Without runLocalJobs,
//       the job would enqueue and stay pending forever.
function assertEveryJobHasConsumer(options: ApiEntrypointOptions): void {
  const allJobs = [...options.registry.getAllJobs().values()];
  if (allJobs.length > 0 && !options.jobs) {
    throw new Error(
      `[entrypoint] createApiEntrypoint: registry declares ${allJobs.length} job(s) but no \`jobs\` block was passed. ` +
        `Event-triggered writes would silently drop their enqueue. Add \`jobs: { redisUrl: ... }\` to createApiEntrypoint options.`,
    );
  }
  // skip: without a jobs block there are no jobs, and runLocalJobs consumes the "api" lane
  if (!options.jobs || options.jobs.runLocalJobs) return;
  const apiOnlyJobs = allJobs.filter((j) => j.runIn === "api").map((j) => j.name);
  if (apiOnlyJobs.length > 0) {
    throw new Error(
      `[entrypoint] createApiEntrypoint: ${apiOnlyJobs.length} job(s) declared runIn="api" but runLocalJobs is not set — these jobs would have no consumer. ` +
        `Set \`jobs: { runLocalJobs: true, ... }\` or change the jobs' runIn to "worker". Affected: ${apiOnlyJobs.join(", ")}`,
    );
  }
}

export function createApiEntrypoint(options: ApiEntrypointOptions): ApiEntrypoint {
  const { lifecycle, serverOptions, runnerHost } = prepareEntrypoint(options);
  assertEveryJobHasConsumer(options);

  // When the app declares any jobs, the API process needs a job-enqueuer
  // so event-triggered jobs fired as afterCommit-hooks of a write reach
  // the queue at all. `runLocalJobs: true` upgrades the enqueuer to a full
  // runner that also consumes the "api" lane's queue in-process.
  const apiJobRunner = options.jobs
    ? buildJobRunnerWithHook(
        runnerHost,
        options.jobs,
        options.jobs.runLocalJobs ? "api" : undefined,
      )
    : undefined;

  // Without `runLocal` the dispatcher is skipped entirely (`{disabled:true}`)
  // — an API process behind a dedicated worker doesn't hold an idle poller.
  // WITH `runLocal` this process fills every role (single-container), so
  // processLane is "both": worker-lane MSPs must run here or they'd never
  // apply anywhere.
  const { runLocal: runLocalDispatcher, ...dispatcherTunables } = options.eventDispatcher ?? {};
  const server = buildApiServer(serverOptions, {
    lifecycle,
    eventDispatcher: runLocalDispatcher ? dispatcherTunables : { disabled: true },
    jobRunner: apiJobRunner,
    processLane: runLocalDispatcher ? "both" : "api",
  });
  apiJobRunner?.attachDispatcher(dispatcherToWriteRef(server.dispatcher));

  return {
    app: server.app,
    jwt: server.jwt,
    sseBroker: server.sseBroker,
    lifecycle,
    observability: server.observability,
    dispatcher: server.dispatcher,
    context: server.context,
    lifecycleHooks: server.lifecycleHooks,
    ...(server.eventDispatcher && { eventDispatcher: server.eventDispatcher }),
    mode: "api",
    async start() {
      runStartChecks(options.registry.features.values());
      // Start the local BullMQ worker when runLocalJobs=true; enqueuer-only
      // runners have a no-op .start() by design (JobRunner skips worker
      // creation when consumerLane is undefined).
      if (apiJobRunner) await apiJobRunner.start();
      // Local event-dispatcher (runLocal): begins the poll loop so MSPs
      // apply in-process. stop() is already lifecycle-registered by
      // buildServer.
      if (server.eventDispatcher) await server.eventDispatcher.start();
    },
    async stop(stopOptions) {
      await drainEntrypoint(lifecycle, apiJobRunner ? [apiJobRunner] : [], stopOptions);
    },
  };
}

// --- Worker entrypoint ----------------------------------------------------

export function createWorkerEntrypoint(options: WorkerEntrypointOptions): WorkerEntrypoint {
  const { lifecycle, serverOptions, runnerHost } = prepareEntrypoint(options);
  const jobRunner = buildJobRunnerWithHook(runnerHost, options, "worker");
  // Worker path is narrower — no HTTP-specific options. `eventDispatcher`
  // comes straight from the caller (LISTEN/NOTIFY wiring, pollIntervalMs).
  // `processLane` is "worker" — any MSP with runIn="api" gets filtered out
  // of this process's dispatcher.
  const server = buildServer({
    ...sharedServerOptions(serverOptions, lifecycle, jobRunner),
    processLane: "worker",
    eventDispatcher: serverOptions.eventDispatcher,
  });
  jobRunner.attachDispatcher(dispatcherToWriteRef(server.dispatcher));
  const eventDispatcher = requireDispatcher(server, "worker");

  return {
    lifecycle,
    eventDispatcher,
    jobRunner,
    observability: server.observability,
    dispatcher: server.dispatcher,
    context: server.context,
    mode: "worker",
    async start() {
      runStartChecks(options.registry.features.values());
      await eventDispatcher.start();
      await jobRunner.start();
    },
    async stop(stopOptions) {
      await drainEntrypoint(lifecycle, [jobRunner], stopOptions);
    },
  };
}

// --- All-in-one entrypoint ------------------------------------------------

export function createAllInOneEntrypoint(options: AllInOneEntrypointOptions): AllInOneEntrypoint {
  const { lifecycle, serverOptions, runnerHost } = prepareEntrypoint(options);

  // All-in-one consumes BOTH lanes: two runners, each with a BullMQ worker
  // for its own lane's queue. Both runners hold queue-clients for both
  // lanes, so dispatch()/handleEvent() always route per jobDef.runIn —
  // picking either runner as the dispatcher's enqueuer surface would work.
  // The worker runner wins the dispatcherOptions slot by convention (that's
  // where the majority of jobs live). Each runner handles cron/boot for
  // its own lane in its own .start().
  const workerJobRunner = buildJobRunnerWithHook(runnerHost, options, "worker");
  const apiJobRunner = buildJobRunnerWithHook(runnerHost, options, "api", "jobRunnerApi");

  // Same builder as the API path — but WITH the caller's eventDispatcher
  // config instead of `{disabled:true}`, so buildServer wires the poller
  // alongside the HTTP app. processLane "both" disables MSP lane-filter
  // entirely: all-in-one is a single process that fills every role, so
  // every MSP (api-only, worker-only, both) must run here. `runLocal` is
  // the API-mode flag — all-in-one is always local, strip it.
  const { runLocal: _runLocal, ...allInOneDispatcherTunables } = options.eventDispatcher ?? {};
  const server = buildApiServer(serverOptions, {
    lifecycle,
    eventDispatcher: allInOneDispatcherTunables,
    jobRunner: workerJobRunner,
    processLane: "both",
  });
  workerJobRunner.attachDispatcher(dispatcherToWriteRef(server.dispatcher));
  apiJobRunner.attachDispatcher(dispatcherToWriteRef(server.dispatcher));
  const eventDispatcher = requireDispatcher(server, "all-in-one");

  return {
    app: server.app,
    jwt: server.jwt,
    sseBroker: server.sseBroker,
    lifecycle,
    eventDispatcher,
    jobRunner: workerJobRunner,
    observability: server.observability,
    dispatcher: server.dispatcher,
    context: server.context,
    lifecycleHooks: server.lifecycleHooks,
    mode: "all-in-one",
    async start() {
      runStartChecks(options.registry.features.values());
      await eventDispatcher.start();
      await workerJobRunner.start();
      await apiJobRunner.start();
    },
    async stop(stopOptions) {
      await drainEntrypoint(lifecycle, [workerJobRunner, apiJobRunner], stopOptions);
    },
  };
}

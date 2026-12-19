import { createJobRunLogger } from "@cosmicdrift/kumiko-bundled-features/jobs";
import type { SseBroker } from "@cosmicdrift/kumiko-framework/api";
import type { DbConnection } from "@cosmicdrift/kumiko-framework/db";
import { type Registry, SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";
import type { AppContext, JobRunIn } from "@cosmicdrift/kumiko-framework/engine/types";
import {
  createJobRunner,
  type JobRunner,
  maintenanceWindowFromEnv,
} from "@cosmicdrift/kumiko-framework/jobs";
import { createFallbackLogger } from "@cosmicdrift/kumiko-framework/logging";
import {
  createLiveSources,
  type Dispatcher,
  dispatcherToWriteRef,
} from "@cosmicdrift/kumiko-framework/pipeline";

export function jobRunLoggerCallbacks(
  registry: Registry,
  db: DbConnection,
  sseBroker?: SseBroker,
): ReturnType<typeof createJobRunLogger> | undefined {
  if (registry.getFeature("jobs") === undefined) return undefined;
  return createJobRunLogger({
    db,
    registry,
    ...(sseBroker !== undefined && {
      liveSources: createLiveSources({
        sseBroker,
        registry,
        tenantId: SYSTEM_TENANT_ID,
        log: createFallbackLogger("job-run-logger"),
        allowOtherTenants: true,
      }),
    }),
  });
}

/** Dev-server parity: consume api + worker lanes when jobs are registered. */
export async function startDevJobRunners(opts: {
  readonly registry: Registry;
  readonly db: DbConnection;
  readonly context: AppContext;
  readonly redisUrl: string;
  readonly dispatcher: Dispatcher;
  // Redis is shared across boots and apps (unlike the ephemeral per-boot
  // test DB); no silent default here so every caller is forced to pick a
  // prefix that isolates its own queues.
  readonly queueNamePrefix: string;
  readonly sseBroker?: SseBroker;
}): Promise<{ readonly runners: readonly JobRunner[]; readonly stop: () => Promise<void> }> {
  const jobs = [...opts.registry.getAllJobs().values()];
  if (opts.registry.getFeature("jobs") === undefined || jobs.length === 0) {
    return { runners: [], stop: async () => {} };
  }

  const logger = jobRunLoggerCallbacks(opts.registry, opts.db, opts.sseBroker);
  if (logger === undefined) return { runners: [], stop: async () => {} };
  const runners: JobRunner[] = [];
  // `?? "worker"` mirrors job-runner's laneForJob: a job without an explicit
  // runIn is enqueued onto the worker lane, so filtering those out would leave
  // its queue without a consumer whenever no other job named the lane.
  const lanes = new Set<JobRunIn>(jobs.map((j) => j.runIn ?? "worker"));

  for (const lane of lanes) {
    const jr = createJobRunner({
      registry: opts.registry,
      context: { ...opts.context, db: opts.db },
      redisUrl: opts.redisUrl,
      queueNamePrefix: opts.queueNamePrefix,
      consumerLane: lane,
      maintenanceWindow: maintenanceWindowFromEnv(),
      ...(opts.sseBroker && { sseBroker: opts.sseBroker }),
      ...logger,
    });
    // Without this, ctx.dispatch.write/ctx.dispatch.queryAs inside a dev-run job throw
    // "dispatcher attached — call attachDispatcher() first" on their first
    // call — the prod entrypoints attach automatically, dev boot must too.
    jr.attachDispatcher(dispatcherToWriteRef(opts.dispatcher));
    await jr.start();
    runners.push(jr);
  }

  return {
    runners,
    stop: async () => {
      for (const runner of runners) await runner.stop();
    },
  };
}

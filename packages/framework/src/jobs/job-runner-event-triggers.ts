import type { JobDefinition } from "@cosmicdrift/kumiko-types/config";
import type { JobTriggerEvent } from "@cosmicdrift/kumiko-types/handlers";
import type { Tracer } from "@cosmicdrift/kumiko-types/observability";
import type { JobsOptions, Queue } from "bullmq";
import { requestContext } from "../api/request-context.ts";
import type { JobRunIn, Registry, SessionUser } from "../engine/types/index.ts";
import { buildRetryBullOpts } from "./job-retry-policy.ts";
import { captureTraceContext, stampGatedWriteOrigin, TRACE_CONTEXT_KEY } from "./job-run-data.ts";
import {
  announceQueued,
  isOverPerTenantLimit,
  type JobRunnerScope,
  laneForJob,
} from "./job-runner-scope.ts";
import { acquireTenantCapLock } from "./job-runner-tenant-cap-lock.ts";
import type { JobRunner } from "./job-runner-types.ts";
import { resolveMaxPerTenant } from "./max-per-tenant.ts";

// Equality filter on top-level payload fields for a job's trigger.where —
// lets N jobs share one broad event QN, partitioned by a payload
// discriminant instead of needing N distinct event types.
function payloadMatchesTriggerFilter(
  where: Readonly<Record<string, string | number | boolean>> | undefined,
  payload: Record<string, unknown>,
): boolean {
  if (!where) return true;
  return Object.entries(where).every(([key, value]) => payload[key] === value);
}

type EventJobTrigger = Extract<JobDefinition["trigger"], { readonly on: unknown }>;

function eventTriggerMatches(
  trigger: EventJobTrigger,
  eventName: string,
  payload: Record<string, unknown>,
): boolean {
  const matches = Array.isArray(trigger.on)
    ? trigger.on.includes(eventName)
    : trigger.on === eventName;
  return matches && payloadMatchesTriggerFilter(trigger.where, payload);
}

// BullMQ rejects ":" in custom ids; job QNs and event ids contain them or dashes.
function eventTriggeredJobId(jobName: string, eventId: string): string {
  return `event.${jobName.replaceAll(":", ".")}.${eventId}`;
}

export type JobEventTriggerDeps = {
  readonly scope: JobRunnerScope;
  readonly queues: Readonly<Record<JobRunIn, Queue>>;
  readonly tracer: Tracer;
  readonly allJobs: ReturnType<Registry["getAllJobs"]>;
};

export function createJobEventTriggers(
  deps: JobEventTriggerDeps,
): Pick<JobRunner, "handleEvent" | "handleCatchUpEvent"> {
  const { scope, queues, tracer, allJobs } = deps;

  async function enqueueEventTriggeredJob(
    name: string,
    jobDef: JobDefinition,
    eventName: string,
    payload: Record<string, unknown>,
    user: SessionUser | undefined,
    triggerEvent: JobTriggerEvent | undefined,
    jobId?: string,
  ): Promise<void> {
    // Same correlation propagation as dispatch(): the job keeps the causal chain.
    const traceCtx = captureTraceContext(tracer);
    const reqCtx = requestContext.get();
    const data: Record<string, unknown> = { ...payload };
    if (user) {
      data["_tenantId"] = user.tenantId;
      data["_triggeredById"] = user.id;
    }
    // _triggerName tells a multi-trigger handler which trigger fired; set for single triggers too.
    data["_triggerName"] = eventName;
    if (triggerEvent) data["_triggerEvent"] = triggerEvent;
    if (traceCtx) data[TRACE_CONTEXT_KEY] = traceCtx;
    if (reqCtx?.correlationId) data["_correlationId"] = reqCtx.correlationId;
    // Same maxPerTenant guard as dispatch — events that fan into many
    // jobs must respect the per-tenant cap or the limit is one-sided.
    const maxPerTenant = resolveMaxPerTenant(jobDef);
    const capped = maxPerTenant?.onLimit === "skip" && user?.tenantId !== undefined;
    const releaseCapLock = capped
      ? await acquireTenantCapLock(scope, name, String(user.tenantId))
      : undefined;
    try {
      if (
        capped &&
        (await isOverPerTenantLimit(scope, name, String(user.tenantId), maxPerTenant.limit))
      ) {
        // skip: onLimit "skip" drops this trigger on purpose while the tenant is at its cap.
        return;
      }
      stampGatedWriteOrigin(data);
      const bullOpts: JobsOptions = { ...buildRetryBullOpts(jobDef) };
      if (jobId !== undefined) bullOpts.jobId = jobId;
      // Route to the job's declared lane, not a fixed queue.
      const job = await queues[laneForJob(jobDef)].add(name, data, bullOpts);
      await announceQueued(scope, name, jobDef, job, data);
    } finally {
      await releaseCapLock?.();
    }
  }

  return {
    async handleEvent(
      eventName: string,
      payload: Record<string, unknown>,
      user?: SessionUser,
      triggerEvent?: JobTriggerEvent,
    ): Promise<void> {
      for (const [name, jobDef] of allJobs) {
        if (!("on" in jobDef.trigger) || jobDef.trigger.catchUp) continue;
        // skip: other trigger types (cron, manual) do not respond to events;
        // catchUp jobs are fed by their own consumer (handleCatchUpEvent).
        if (!eventTriggerMatches(jobDef.trigger, eventName, payload)) continue;
        await enqueueEventTriggeredJob(
          name,
          jobDef,
          eventName,
          payload,
          user,
          triggerEvent,
          triggerEvent === undefined ? undefined : eventTriggeredJobId(name, triggerEvent.id),
        );
      }
    },
    async handleCatchUpEvent(
      jobName: string,
      eventName: string,
      payload: Record<string, unknown>,
      user: SessionUser,
      triggerEvent: JobTriggerEvent,
    ): Promise<void> {
      const jobDef = allJobs.get(jobName);
      // A stale consumer for a removed or changed job, or an event the trigger filters out, runs nothing.
      if (
        jobDef &&
        "on" in jobDef.trigger &&
        jobDef.trigger.catchUp &&
        eventTriggerMatches(jobDef.trigger, eventName, payload)
      ) {
        await enqueueEventTriggeredJob(
          jobName,
          jobDef,
          eventName,
          payload,
          user,
          triggerEvent,
          eventTriggeredJobId(jobName, triggerEvent.id),
        );
      }
    },
  };
}

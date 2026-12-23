import { parseTenantId } from "@cosmicdrift/kumiko-types/identifiers";
import { isOneOf, propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import { resolveMaxPerTenant } from "../jobs/max-per-tenant.ts";
import { isPositiveInt } from "../utils/is-positive-int.ts";
import { qualify, type RegistryState } from "./registry-state.ts";
import {
  buildSoftDeleteCleanupJob,
  buildSoftDeleteCleanupSystemJob,
  SOFT_DELETE_CLEANUP_JOB,
  SOFT_DELETE_CLEANUP_SYSTEM_JOB,
  SOFT_DELETE_GRACE_DAYS_KEY,
  softDeleteGraceDaysConfig,
} from "./soft-delete-cleanup.ts";
import { type FeatureDefinition, SYSTEM_TENANT_ID } from "./types/index.ts";

const JOB_RUN_IN = ["api", "worker"] as const;

export function populateJobs(state: RegistryState, feature: FeatureDefinition): void {
  for (const [name, jobDef] of Object.entries(feature.jobs ?? {})) {
    const qualifiedName = qualify(feature.name, "job", name);
    if (state.jobMap.has(qualifiedName)) {
      throw new Error(`Duplicate job: "${qualifiedName}" (registered by multiple features)`);
    }
    // The type already excludes "both"; this catches serialized or plugin-built jobs. BullMQ
    // queues are lane-scoped, so "both" would deliver every dispatch twice.
    const runIn = propertyOf(jobDef, "runIn");
    if (runIn !== undefined && !isOneOf(JOB_RUN_IN, runIn)) {
      throw new Error(
        `Invalid runIn "${String(runIn)}" on job "${qualifiedName}" — jobs must be pinned to a single lane ("api" or "worker"). "both" is not allowed because BullMQ queues are lane-scoped.`,
      );
    }
    state.jobMap.set(qualifiedName, { ...jobDef, name: qualifiedName });
    state.jobFeatureMap.set(qualifiedName, feature.name);
  }
}

export function validatePerTenantJobOptions(state: RegistryState): void {
  for (const [jobName, jobDef] of state.jobMap) {
    if (jobDef.includeSystemTenant && !jobDef.perTenant) {
      throw new Error(`Job "${jobName}" sets includeSystemTenant without perTenant`);
    }
    const { onlyTenants } = jobDef;
    if (onlyTenants === undefined) continue;
    if (!jobDef.perTenant) {
      throw new Error(`Job "${jobName}" sets onlyTenants without perTenant`);
    }
    if ("on" in jobDef.trigger) {
      throw new Error(
        `Job "${jobName}" sets onlyTenants on an event trigger; event-triggered runs take the event's tenant`,
      );
    }
    if (onlyTenants.length === 0) {
      throw new Error(`Job "${jobName}" sets an empty onlyTenants list`);
    }
    if (jobDef.includeSystemTenant) {
      throw new Error(`Job "${jobName}" cannot combine onlyTenants with includeSystemTenant`);
    }
    for (const id of onlyTenants) assertListableTenant(jobName, id);
  }
}

function assertListableTenant(jobName: string, id: string): void {
  if (parseTenantId(id) === null) {
    throw new Error(`Job "${jobName}" lists "${id}" in onlyTenants, which is not a tenant id`);
  }
  if (id === SYSTEM_TENANT_ID) {
    throw new Error(
      `Job "${jobName}" lists the system tenant in onlyTenants; a job without perTenant already runs for it`,
    );
  }
}

// Boot gates run inline in JobRunner.start(), which has neither the per-tenant fan-out nor the
// sequential lock's re-enqueue: the gate would pass without ever running the handler.
export function validateBootGates(state: RegistryState): void {
  for (const [jobName, jobDef] of state.jobMap) {
    if (!jobDef.bootGate) continue;
    if (jobDef.perTenant) {
      throw new Error(`Job "${jobName}" cannot combine bootGate with perTenant`);
    }
    if (jobDef.concurrency === "sequential") {
      throw new Error(`Job "${jobName}" cannot combine bootGate with concurrency "sequential"`);
    }
    // runOnBoot would enqueue the same handler again under the same boot job id (shared bull_job_id).
    if (jobDef.runOnBoot) {
      throw new Error(`Job "${jobName}" cannot combine bootGate with runOnBoot`);
    }
  }
}

// A bad delayMs would make BullMQ silently compute NaN delays.
export function validateJobBackoff(state: RegistryState): void {
  for (const [jobName, jobDef] of state.jobMap) {
    if (typeof jobDef.backoff !== "object") continue;
    const { delayMs } = jobDef.backoff;
    if (delayMs !== undefined && !isPositiveInt(delayMs)) {
      throw new Error(
        `Job "${jobName}" backoff.delayMs must be a positive integer (got ${delayMs})`,
      );
    }
  }
}

export function validateMaxDefers(state: RegistryState): void {
  for (const [jobName, jobDef] of state.jobMap) {
    const { maxDefers } = jobDef;
    if (maxDefers !== undefined && !isPositiveInt(maxDefers)) {
      throw new Error(`Job "${jobName}" maxDefers must be a positive integer (got ${maxDefers})`);
    }
  }
}

export function validateMaxPerTenant(state: RegistryState): void {
  for (const [jobName, jobDef] of state.jobMap) {
    const resolved = resolveMaxPerTenant(jobDef);
    if (!resolved) continue;
    if (!isPositiveInt(resolved.limit)) {
      throw new Error(
        `Job "${jobName}" maxPerTenant limit must be a positive integer (got ${resolved.limit})`,
      );
    }
    const replaysHistory = "on" in jobDef.trigger && jobDef.trigger.catchUp;
    if (resolved.onLimit === "skip" && replaysHistory) {
      throw new Error(
        `Job "${jobName}" cannot combine trigger.catchUp with maxPerTenant onLimit "skip" (a plain number is skip): a replay must not discard history. Use onLimit "defer".`,
      );
    }
    // The plain-number form carries no deferMs.
    if (typeof jobDef.maxPerTenant !== "object") continue;
    const { deferMs } = jobDef.maxPerTenant;
    if (deferMs !== undefined && !isPositiveInt(deferMs)) {
      throw new Error(
        `Job "${jobName}" maxPerTenant.deferMs must be a positive integer (got ${deferMs})`,
      );
    }
    // The inline boot-gate path has no BullMQ token to move the job to delayed with.
    if (resolved.onLimit === "defer" && jobDef.bootGate) {
      throw new Error(`Job "${jobName}" cannot combine bootGate with maxPerTenant onLimit "defer"`);
    }
  }
}

// The framework owns the cleanup cron and its grace-days config key: any softDelete entity
// brings them along, no feature declares them. Their owner segment is reserved.
export function autoWireSoftDeleteJobs(state: RegistryState): void {
  // skip: without a softDelete entity there is nothing to clean up
  if (![...state.entityMap.values()].some((entity) => entity.softDelete)) return;
  state.jobMap.getOrInsertComputed(SOFT_DELETE_CLEANUP_JOB, () => buildSoftDeleteCleanupJob());
  state.jobMap.getOrInsertComputed(SOFT_DELETE_CLEANUP_SYSTEM_JOB, () =>
    buildSoftDeleteCleanupSystemJob(),
  );
  state.configKeyMap.getOrInsert(SOFT_DELETE_GRACE_DAYS_KEY, softDeleteGraceDaysConfig);
}

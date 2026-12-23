import type { JobDefinition } from "@cosmicdrift/kumiko-types/config";
import type { NameOrRef } from "@cosmicdrift/kumiko-types/handlers";
import { escapeHatchGrantsProblem } from "@cosmicdrift/kumiko-types/handlers";
import { isValidIanaTimeZone } from "../time/iana.ts";
import { bootRuleError } from "./boot-validator/boot-rule.ts";
import { DEFINITION_CONFIG_EVENTS_JOBS_RULES } from "./boot-validator/definition-config-events-jobs-rules.ts";
import { reasonProblem } from "./escape-hatch-reason.ts";
import { resolveName } from "./handler-helpers.ts";
import { ANONYMOUS_ROLE, SYSTEM_ROLE } from "./system-user.ts";

function jobRunAsProblem(runAs: JobDefinition["runAs"]): string | undefined {
  if (runAs === undefined) return undefined;
  if (runAs.roles.length === 0) return "roles is empty; omit runAs instead";
  const reserved = runAs.roles.find((role) => role === SYSTEM_ROLE || role === ANONYMOUS_ROLE);
  if (reserved !== undefined) return `"${reserved}" is reserved and cannot be a job role`;
  return undefined;
}

function assertScheduleTrigger(
  featureName: string,
  jobName: string,
  trigger: JobDefinition["trigger"],
): void {
  if ("maintenance" in trigger && trigger.maintenance !== true) {
    throw bootRuleError(DEFINITION_CONFIG_EVENTS_JOBS_RULES.jobMaintenanceTriggerInvalid, {
      message:
        `[Feature ${featureName}] r.job("${jobName}") declares trigger { maintenance: ${JSON.stringify(trigger.maintenance)} } — ` +
        "the only valid value is true; the run time comes from KUMIKO_MAINTENANCE_WINDOW.",
    });
  }
  if ("wakesSleepingApp" in trigger && trigger.wakesSleepingApp !== undefined) {
    const isScheduled = "cron" in trigger || "maintenance" in trigger;
    if (!isScheduled || trigger.wakesSleepingApp !== false) {
      throw bootRuleError(DEFINITION_CONFIG_EVENTS_JOBS_RULES.jobWakesSleepingAppInvalid, {
        message:
          `[Feature ${featureName}] r.job("${jobName}") declares trigger { wakesSleepingApp: ${JSON.stringify(trigger.wakesSleepingApp)} } — ` +
          "only false is valid, and only on a cron or maintenance trigger; leave it out to wake the app.",
      });
    }
  }
  if ("cron" in trigger && trigger.tz !== undefined && !isValidIanaTimeZone(trigger.tz)) {
    throw bootRuleError(DEFINITION_CONFIG_EVENTS_JOBS_RULES.jobCronTimezoneInvalid, {
      message:
        `[Feature ${featureName}] r.job("${jobName}") declares trigger { cron, tz: ${JSON.stringify(trigger.tz)} } — ` +
        'tz must be an IANA time zone name such as "Europe/Berlin".',
    });
  }
}

export function assertJobDefinition(
  featureName: string,
  jobName: string,
  options: Pick<JobDefinition, "escapeHatch" | "runAs" | "trigger">,
): void {
  const { escapeHatch, runAs, trigger } = options;
  const escapeHatchProblem =
    escapeHatch === undefined
      ? undefined
      : (reasonProblem(escapeHatch.reason) ?? escapeHatchGrantsProblem(escapeHatch));
  if (escapeHatchProblem !== undefined) {
    throw bootRuleError(DEFINITION_CONFIG_EVENTS_JOBS_RULES.jobEscapeHatchInvalid, {
      message: `[Feature ${featureName}] r.job("${jobName}") declares an invalid escapeHatch — ${escapeHatchProblem}`,
    });
  }
  const runAsProblem = jobRunAsProblem(runAs);
  if (runAsProblem !== undefined) {
    throw bootRuleError(DEFINITION_CONFIG_EVENTS_JOBS_RULES.jobRunAsInvalid, {
      message: `[Feature ${featureName}] r.job("${jobName}") declares an invalid runAs — ${runAsProblem}`,
    });
  }
  assertScheduleTrigger(featureName, jobName, trigger);
}

// Resolves the NameOrRef(s) in trigger.on. For the multi-trigger form, arrays
// become arrays of resolved strings while a single value remains a string;
// the job runner distinguishes them with Array.isArray.
export function resolveJobTrigger(trigger: JobDefinition["trigger"]): JobDefinition["trigger"] {
  if (!("on" in trigger)) return trigger;
  const { on, where, catchUp } = trigger;
  return {
    on: Array.isArray(on) ? on.map(resolveName) : resolveName(on as NameOrRef), // @cast-boundary engine-bridge
    ...(where !== undefined && { where }),
    ...(catchUp !== undefined && { catchUp }),
  };
}

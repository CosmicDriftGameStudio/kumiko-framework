/// <reference types="temporal-polyfill/global" preserve="true" />

import type { JobDefinition } from "@cosmicdrift/kumiko-types/config";
import { isKumikoError } from "../errors/kumiko-error.ts";
import { trailingErrorKindOf } from "../logging/error-kind.ts";
import { redactErrorText, scrubLogText } from "../logging/index.ts";
import type { Logger } from "../logging/types.ts";
import { compareByCodepoint } from "../utils/compare.ts";
import type { JobLogEntry, JobSubjectValue } from "./job-runner-types.ts";

// The run log keeps data for the tenant-visible run record; the pod log gets only the
// redacted message template plus job/runId/level and the error kind, because stdout outlives crypto-shredded payloads.
// Callers append free error text after the first ": "; a bare ":" keeps "[feature:part]" prefixes. Of the tail only an error kind reaches stdout.
export type JobLogSink = {
  readonly logger: Pick<Logger, "warn" | "error">;
  readonly job: string;
  readonly runId: string;
};

function messageTemplate(msg: string): string {
  const separator = msg.indexOf(": ");
  return separator === -1 ? msg : msg.slice(0, separator);
}

export function createJobLogger(
  logs: JobLogEntry[],
  baseContext: Record<string, unknown> = {},
  sink?: JobLogSink,
): Logger {
  function push(level: "info" | "warn" | "error", msg: string, data?: Record<string, unknown>) {
    const merged = { ...baseContext, ...data };
    const message = Object.keys(merged).length > 0 ? `${msg} ${JSON.stringify(merged)}` : msg;
    logs.push({ level, message, timestamp: Temporal.Now.instant() });
    if (sink && level !== "info") {
      const errorKind = trailingErrorKindOf(msg);
      sink.logger[level](scrubLogText(redactErrorText(messageTemplate(msg))), {
        job: sink.job,
        runId: sink.runId,
        level,
        ...(errorKind !== undefined && { errorKind }),
      });
    }
  }
  const logger: Logger = {
    info: (msg, data) => push("info", msg, data),
    warn: (msg, data) => push("warn", msg, data),
    error: (msg, data) => push("error", msg, data),
    // No-op by design, not missing coverage: JobLogEntry.level (and the
    // persisted run-completed/-failed event schema in bundled-features/
    // jobs/events.ts) only has info|warn|error — a job's debug() calls have
    // nowhere durable to land.
    debug() {},
    child(context) {
      return createJobLogger(logs, { ...baseContext, ...context }, sink);
    },
  };
  return logger;
}

// Single source of the stored subject string: the writer (jobSubjectKey) and
// the tenant failures query both go through it. Matching is exact — field names
// and JSON types must equal what the writer stored (`"1"` is not `1`).
export function serializeJobSubject(subject: Readonly<Record<string, JobSubjectValue>>): string {
  return JSON.stringify(
    Object.keys(subject)
      .sort(compareByCodepoint)
      .map((field) => [field, subject[field] ?? null]),
  );
}

function isJobSubjectValue(value: unknown): value is JobSubjectValue {
  return (
    value === null ||
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
  );
}

// Stable identity for the declared payload fields: sorted keys, so two runs
// with the same subject values produce the same string and the later one
// replaces the earlier record. Non-primitives would serialize into something
// no caller can reconstruct for a lookup, so they fail the run loudly.
export function jobSubjectKey(
  jobName: string,
  payload: Record<string, unknown>,
  fields: readonly string[] | undefined,
  declaration: "tenantVisibleFailure" | "tenantVisibleRun",
): string | null {
  if (fields === undefined || fields.length === 0) return null;
  const entries = fields.map((field) => {
    const value = payload[field] ?? null;
    if (!isJobSubjectValue(value)) {
      throw new Error(
        `Job "${jobName}": ${declaration}.subjectFields["${field}"] must be a primitive, got ${typeof value}`,
      );
    }
    return [field, value] as const;
  });
  return serializeJobSubject(Object.fromEntries(entries));
}

// Only a translation key ever travels to the tenant: the thrown error's own
// i18nKey when it carries one, otherwise the key declared at the job. The
// error message itself can echo provider or payload content and stays on the
// run row and in the run log.
export function tenantFailureMessageKey(
  err: unknown,
  declaration: JobDefinition["tenantVisibleFailure"],
): string | null {
  // skip: job did not opt in — nothing tenant-visible to record
  if (!declaration) return null;
  if (isKumikoError(err) && err.i18nKey.length > 0) return err.i18nKey;
  return declaration.messageKey;
}

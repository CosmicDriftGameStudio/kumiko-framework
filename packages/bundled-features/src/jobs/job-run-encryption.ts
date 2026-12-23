import {
  configuredPiiSubjectKms,
  encryptPiiValueForSubject,
  encryptPiiValuesForSubject,
  KeyErasedError,
  type LocalKeyKmsAdapter,
  PII_ERASED_SENTINEL,
  type SubjectId,
} from "@cosmicdrift/kumiko-framework/crypto";
import { type DbConnection, insertMany } from "@cosmicdrift/kumiko-framework/db";
import { SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";
import { parseJobInstant } from "./job-instant.ts";
import { jobRunLogsTable } from "./job-run-table.ts";

// Run rows hang on SYSTEM_TENANT_ID and a null trigger is a cron/system run;
// job-run-table.ts declares whenAbsent: "tenant" for exactly that case, so the
// logger must resolve the same subject the entity chain would.
function jobRunSubject(triggeredById: string | null): SubjectId {
  return triggeredById === null
    ? { kind: "tenant", tenantId: SYSTEM_TENANT_ID }
    : { kind: "user", userId: triggeredById };
}

// Same per-subject encryption as encryptFailureError/encryptStartedPayload,
// applied to a single value — shared so payload/message/error all go
// through the identical erased-key fallback. A key erased right before (or
// between) any of these callbacks must not blow up the write (status is
// already committed by the time logs/error land): fall back to the
// sentinel like decryptPiiValueForSubject does on the read side, instead of
// throwing and dropping the rest of the batch — or, for onJobStart, the
// whole run row.
async function encryptOrSentinel(
  kms: LocalKeyKmsAdapter,
  subject: SubjectId,
  value: string,
  field: string,
): Promise<string> {
  try {
    return await encryptPiiValueForSubject(
      kms,
      subject,
      value,
      { requestId: "jobs:job-run-logger" },
      field,
    );
  } catch (e) {
    if (!(e instanceof KeyErasedError)) throw e;
    return PII_ERASED_SENTINEL;
  }
}

// Same per-subject encryption as encryptStartedPayload, applied to each
// batched log line's `message` before insertMany into
// jobRunLogsTable — that table is unmanaged/direct-write, so there is no
// event-piiFields catalog to lean on here either. "message" is the AAD
// field name and must match the field passed to decryptStoredPiiValues on
// read (detail.query.ts) or decrypt fails loud. Absent KMS (rollout mode)
// stays plaintext. One key lookup per batch; an erased key writes the sentinel.
async function encryptLogMessages<T extends { readonly message: string }>(
  logs: readonly T[],
  triggeredById: string | null,
): Promise<T[]> {
  const kms = configuredPiiSubjectKms();
  if (!kms) return [...logs];
  let messages: string[];
  try {
    messages = await encryptPiiValuesForSubject(
      kms,
      jobRunSubject(triggeredById),
      logs.map((log) => log.message),
      { requestId: "jobs:job-run-logger" },
      "message",
    );
  } catch (e) {
    if (!(e instanceof KeyErasedError)) throw e;
    messages = logs.map(() => PII_ERASED_SENTINEL);
  }
  return logs.map((log, index) => ({ ...log, message: messages[index] ?? PII_ERASED_SENTINEL }));
}

export async function insertEncryptedRunLogs(
  db: DbConnection,
  runId: string,
  triggeredById: string | null,
  logs: readonly { readonly level: string; readonly message: string; readonly timestamp: string }[],
): Promise<void> {
  // skip: empty log batch — the worker ran silent, no child rows to insert
  if (logs.length === 0) return;
  const encryptedLogs = await encryptLogMessages(logs, triggeredById);
  await insertMany(
    db,
    jobRunLogsTable,
    encryptedLogs.map((log) => ({
      runId,
      level: log.level,
      message: log.message,
      timestamp: parseJobInstant(log.timestamp),
    })),
  );
}

// Mirrors encryptFailureError for the failure-path `error` column:
// stored alongside logs[].message under the same triggering user's DEK, so
// a log/error pair from the same failed run decrypt together or erase
// together. Exported so stale-run-sweep.ts's crash-recovery write (a
// separate, per-row batch path outside onJobFailed) applies the identical
// per-subject encryption instead of writing `error` in the clear.
export async function encryptFailureError(
  error: string,
  triggeredById: string | null,
): Promise<string> {
  const kms = configuredPiiSubjectKms();
  if (!kms) return error;
  return encryptOrSentinel(kms, jobRunSubject(triggeredById), error, "error");
}

// The run-started payload can carry arbitrary user data; triggeredById
// names its owning user. No event-PII catalog involved (the
// jobRun r.defineEvent registrations were removed, so there is nothing to
// catalog) — the subject is known statically, so we encrypt directly. A null subject
// (system cron runs, recipient-less triggers) encrypts under the system
// tenant key. Absent KMS adapter stays plaintext (rollout mode, unchanged).
// A key already erased by the time the trigger lands must not fail
// the whole run-start write — sentinel like the log/error paths.
export async function encryptStartedPayload(
  payload: string | null,
  triggeredById: string | null,
): Promise<string | null> {
  if (payload === null) return payload;
  const kms = configuredPiiSubjectKms();
  if (!kms) return payload;
  return encryptOrSentinel(kms, jobRunSubject(triggeredById), payload, "payload");
}

// Job runs are written straight into their tables, without the event store that encrypts personal
// data elsewhere. So every writer of a payload, a log line or an error encrypts it itself, under
// the key of the user who started the run; erasing that key makes the stored value unreadable.

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  configurePiiSubjectKms,
  decryptPiiFieldValues,
  InMemoryKmsAdapter,
  isPiiCiphertext,
  PII_ERASED_SENTINEL,
  type SubjectId,
} from "@cosmicdrift/kumiko-framework/crypto";
import { fetchOne, selectMany } from "@cosmicdrift/kumiko-framework/db";
import { defineFeature, SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import { resetPiiSubjectKmsForTests, storedEvents } from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { markStaleJobRunsFailed, STALE_JOB_RUN_ERROR } from "../db/queries/stale-run-sweep.ts";
import { createJobRunLogger } from "../job-run-logger.ts";
import { jobRunLogsTable, jobRunsTable } from "../job-run-table.ts";
import { JobHandlers } from "../web/constants.ts";
import { type JobRun, jobsStage, operatorOn, seedRun } from "./jobs-stage.ts";

const SECRET = "user export contained iban DE89370400440532013000";
const SECRET_PAYLOAD = JSON.stringify({ iban: "DE89370400440532013000" });
const EXPORT_JOB = "app:job:export";
const CAPTURE_JOB = "retryapp:job:capture-import";
const SYSTEM_SUBJECT = `tenant:${SYSTEM_TENANT_ID}`;

type Execution = { job: string; payload: unknown; triggeredBy: string | null };
const executions: Execution[] = [];

const retryAppFeature = defineFeature("retryapp", (r) => {
  const manual = { trigger: { manual: true } } as const;
  const recorded =
    (job: string) => async (payload: unknown, ctx: { triggeredBy: { id: string } | null }) => {
      executions.push({ job, payload, triggeredBy: ctx.triggeredBy?.id ?? null });
    };
  r.defineEvent("pinged", z.object({}), { piiFields: "none" });
  r.job({ name: "captureImport", ...manual, handler: recorded(CAPTURE_JOB) });
  r.job({ name: "fanOut", ...manual, perTenant: true, handler: recorded("fan-out") });
  r.job({ name: "onPing", trigger: { on: "pinged" }, handler: recorded("on-ping") });
});

// No run logger on the worker: the tests report the runs themselves.
const stack = jobsStage([retryAppFeature], { jobs: { runLogger: undefined } });
const operator = operatorOn(stack);

class CountingKmsAdapter extends InMemoryKmsAdapter {
  getKeyCalls = 0;
  override getKey(subject: SubjectId): ReturnType<InMemoryKmsAdapter["getKey"]> {
    this.getKeyCalls += 1;
    return super.getKey(subject);
  }
}

let kms: CountingKmsAdapter;
let logger: ReturnType<typeof createJobRunLogger>;
let userId: string;
beforeEach(() => {
  kms = new CountingKmsAdapter();
  configurePiiSubjectKms(kms);
  logger = createJobRunLogger({ db: stack.db, registry: stack.registry });
  userId = crypto.randomUUID();
  executions.length = 0;
});
afterEach(() => resetPiiSubjectKmsForTests());

const eraseUserKey = () => kms.eraseKey({ kind: "user", userId });
const logLine = (message: string) =>
  ({ level: "info", message, timestamp: Temporal.Now.instant() }) as const;

type Owner = { readonly triggeredById?: string };
/** Reports a started run with a payload, which also creates the key of its owner. */
async function startedRun(owner: Owner, jobName = EXPORT_JOB, payload?: string): Promise<string> {
  const bullJobId = crypto.randomUUID();
  await logger.onJobStart?.(jobName, bullJobId, { payload: payload ?? SECRET_PAYLOAD, ...owner });
  return bullJobId;
}
const runRow = (bullJobId: string) =>
  fetchOne<JobRun>(stack.db, jobRunsTable, { bullJobId }).then((run) => {
    if (!run) throw new Error(`no run ${bullJobId}`);
    return run;
  });
const messagesOf = async ({ id: runId }: JobRun) =>
  (await selectMany<{ message: string }>(stack.db, jobRunLogsTable, { runId })).map(
    (line) => line.message,
  );

type Field = "payload" | "error" | "message";
const decrypted = async (field: Field, value: unknown) =>
  (await decryptPiiFieldValues({ [field]: value }, [field], kms, { requestId: "t" }))[field];
function expectEncryptedUnder(value: unknown, subject: string): void {
  expect(isPiiCiphertext(value)).toBe(true);
  expect(String(value)).toContain(subject);
}

type Writer = {
  readonly field: Field;
  readonly text: string;
  readonly endStatus: string;
  /** Writes `text` for a run of the owner, `started` or a new one, and returns the run's id. */
  readonly write: (started: string, owner: Owner) => Promise<string>;
};
const writers: [string, Writer][] = [
  [
    "the payload of a started run",
    {
      field: "payload",
      text: SECRET_PAYLOAD,
      endStatus: "running",
      write: (_started, owner) => startedRun(owner),
    },
  ],
  [
    "a log line of a completed run",
    {
      field: "message",
      text: SECRET,
      endStatus: "completed",
      write: async (started) => {
        await logger.onJobComplete?.(EXPORT_JOB, started, 5, [logLine(SECRET)]);
        return started;
      },
    },
  ],
  [
    "a log line of a failed run",
    {
      field: "message",
      text: SECRET,
      endStatus: "failed",
      write: async (started) => {
        await logger.onJobFailed?.(EXPORT_JOB, started, "boom", [logLine(SECRET)]);
        return started;
      },
    },
  ],
  [
    "the error of a failed run",
    {
      field: "error",
      text: SECRET,
      endStatus: "failed",
      write: async (started) => {
        await logger.onJobFailed?.(EXPORT_JOB, started, SECRET, []);
        return started;
      },
    },
  ],
  [
    "the error of a run the stale sweep fails",
    {
      field: "error",
      text: STALE_JOB_RUN_ERROR,
      endStatus: "failed",
      write: async (_started, owner) => {
        const id = await seedStaleRun(owner);
        expect((await markStaleJobRunsFailed(stack.db, 24)).runsMarkedFailed).toBe(1);
        return id;
      },
    },
  ],
];
const seedStaleRun = (owner: Owner) => {
  const startedAt = Temporal.Now.instant().subtract({ hours: 48 });
  return seedRun(stack.db, { jobName: EXPORT_JOB, status: "running", startedAt, ...owner });
};

describe.each(writers)("%s", (_name, { field, text, endStatus, write }) => {
  /** The stored value, written after `beforeWrite`; the key of the owner exists by then. */
  async function stored(owner: Owner, beforeWrite: () => unknown = () => {}) {
    const started = await startedRun(owner);
    await beforeWrite();
    const run = await runRow(await write(started, owner));
    expect(run).toMatchObject({ status: endStatus, triggeredById: owner.triggeredById ?? null });
    if (field !== "message") return run[field];
    const messages = await messagesOf(run);
    expect(messages).toHaveLength(1);
    return messages[0];
  }

  test("is stored under the key of the user, and not in the event store", async () => {
    const value = await stored({ triggeredById: userId });
    expectEncryptedUnder(value, `user:${userId}`);
    expect(await decrypted(field, value)).toBe(text);
    expect(await storedEvents(stack.db, { aggregateType: "jobRun" })).toEqual([]);
  });
  test("is unreadable once the key is erased", async () => {
    const value = await stored({ triggeredById: userId });
    expect(isPiiCiphertext(value)).toBe(true);
    await eraseUserKey();
    expect(await decrypted(field, value)).toBe(PII_ERASED_SENTINEL);
  });
  test("is stored as erased, without an error, when the key is already gone", async () => {
    expect(await stored({ triggeredById: userId }, eraseUserKey)).toBe(PII_ERASED_SENTINEL);
  });
  test("is stored under the system tenant's key when no user started the run", async () => {
    const value = await stored({});
    expectEncryptedUnder(value, SYSTEM_SUBJECT);
    expect(await decrypted(field, value)).toBe(text);
  });
  test("stays plaintext without a KMS", async () => {
    expect(await stored({ triggeredById: userId }, resetPiiSubjectKmsForTests)).toBe(text);
  });
});

test("one sweep encrypts the errors of two users under their own keys", async () => {
  const users = [userId, crypto.randomUUID()];
  const ids: string[] = [];
  for (const triggeredById of users) ids.push(await seedStaleRun({ triggeredById }));
  expect((await markStaleJobRunsFailed(stack.db, 24)).runsMarkedFailed).toBe(2);
  for (const [index, id] of ids.entries()) {
    const { error } = await runRow(id);
    expectEncryptedUnder(error, `user:${users[index]}`);
    expect(await decrypted("error", error)).toBe(STALE_JOB_RUN_ERROR);
  }
});

test("25 log lines take one key lookup and read back in their order", async () => {
  const messages = Array.from({ length: 25 }, (_, index) => `${SECRET} #${index}`);
  const started = await startedRun({ triggeredById: userId });
  kms.getKeyCalls = 0;
  await logger.onJobComplete?.(EXPORT_JOB, started, 25, messages.map(logLine));
  expect(kms.getKeyCalls).toBe(1);

  const run = await runRow(started);
  const storedMessages = await messagesOf(run);
  expect(storedMessages.map(isPiiCiphertext)).toEqual(Array(25).fill(true));
  const details = await operator.details(run.id);
  expect(details?.logs.map((line) => line.message)).toEqual(messages);
});

describe("the operator reads plaintext", () => {
  async function failedRunOf(jobName: string, owner: Owner, subject: string): Promise<string> {
    const started = await startedRun(owner, jobName);
    await logger.onJobFailed?.(jobName, started, SECRET, [logLine(SECRET)]);
    const run = await runRow(started);
    for (const value of [run.payload, run.error, ...(await messagesOf(run))]) {
      expectEncryptedUnder(value, subject);
    }
    return run.id;
  }
  const plaintext = { payload: SECRET_PAYLOAD, error: SECRET };

  test("in the details of a user's run", async () => {
    const id = await failedRunOf(EXPORT_JOB, { triggeredById: userId }, `user:${userId}`);
    expect(await operator.details(id)).toMatchObject({ ...plaintext, logs: [{ message: SECRET }] });
  });
  test("in the details of a cron run", async () => {
    const id = await failedRunOf("app:job:cron-detail", {}, SYSTEM_SUBJECT);
    expect(await operator.details(id)).toMatchObject({ ...plaintext, logs: [{ message: SECRET }] });
  });
  test("in the list", async () => {
    // Own job name: the keys of the other tests' runs are gone with their KMS.
    const jobName = "app:job:listed-export";
    const id = await failedRunOf(jobName, { triggeredById: userId }, `user:${userId}`);
    expect((await operator.list({ jobName, limit: 50 })).rows).toMatchObject([
      { id, ...plaintext },
    ]);
  });
});

describe("the retry of a failed run", () => {
  async function failedRun(jobName = CAPTURE_JOB): Promise<JobRun> {
    const started = await startedRun({ triggeredById: userId }, jobName);
    await logger.onJobFailed?.(jobName, started, "boom", []);
    return runRow(started);
  }
  async function refusal({ id: runId }: JobRun) {
    const error = await stack.http.writeErr(JobHandlers.retry, { runId }, TestUsers.systemAdmin);
    await stack.drainJobs();
    expect(executions).toEqual([]);
    return error;
  }

  // Under the operator's name the new run's payload would outlive the key of the user it belongs
  // to.
  test("dispatches the plaintext payload in the name of the original user", async () => {
    const run = await failedRun();
    expect(isPiiCiphertext(run.payload)).toBe(true);
    expect(run).toMatchObject({ status: "failed", triggeredById: userId });
    expect(await operator.retry(run.id)).toMatchObject({ jobName: CAPTURE_JOB });
    await stack.drainJobs();
    const payload = JSON.parse(SECRET_PAYLOAD);
    expect(executions).toEqual([{ job: CAPTURE_JOB, payload, triggeredBy: userId }]);
  });

  const erased = { code: "unprocessable", details: { reason: "job_payload_erased" } };
  test("is refused once the key of the payload is erased", async () => {
    const run = await failedRun();
    await eraseUserKey();
    expect(await refusal(run)).toMatchObject(erased);
  });
  test("is refused when the payload was already stored as erased", async () => {
    await startedRun({ triggeredById: userId });
    await eraseUserKey();
    const run = await failedRun();
    expect(run.payload).toBe(PII_ERASED_SENTINEL);
    expect(await refusal(run)).toMatchObject(erased);
  });
  test("is refused for an encrypted payload when no KMS is configured", async () => {
    const run = await failedRun();
    expect(isPiiCiphertext(run.payload)).toBe(true);
    resetPiiSubjectKmsForTests();
    expect(await refusal(run)).toMatchObject({ code: "unprocessable" });
  });
  test.each([
    ["a perTenant job", "fan-out"],
    ["an event-triggered job", "on-ping"],
  ])("is refused for %s", async (_what, job) => {
    const run = await failedRun(`retryapp:job:${job}`);
    const notRetryable = { code: "unprocessable", details: { reason: "job_not_retryable" } };
    expect(await refusal(run)).toMatchObject(notRetryable);
  });
  test("is a not_found for a job that is no longer registered", async () => {
    const run = await failedRun("retryapp:job:removed");
    expect(await refusal(run)).toMatchObject({ code: "not_found" });
  });
});

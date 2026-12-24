// An erased person leaves no export behind: whenever the erasure lands, before, during or after the
// export, neither the ZIP nor a working download link stays.
import { beforeEach, describe, expect, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  createInMemoryFileProvider,
  type FileStorageProvider,
} from "@cosmicdrift/kumiko-framework/files";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import type { Account } from "../../__tests__/account-stage.ts";
import { USER_STATUS } from "../../user/index.ts";
import { updateUserLifecycle } from "../lib/update-user-lifecycle.ts";
import { EXPORT_JOB_ERROR_USER_ERASED } from "../run-export-jobs.ts";
import { downloadAttemptsTable } from "../schema/download-attempt.ts";
import { EXPORT_JOB_STATUS } from "../schema/export-job.ts";
import {
  UserDataRightsHandlers,
  UserDataRightsJobs,
  UserDataRightsQueries,
} from "../web/constants.ts";
import { aMinuteAgo, dataRightsSuite, inDays, newTenantId } from "./data-rights-stage.ts";

const { Deleted, DeletionRequested, Restricted } = USER_STATUS;
const files = createInMemoryFileProvider();
let deletesFail = false;
/** Runs once, right before the next ZIP is written. */
let beforeZip: (() => Promise<unknown>) | undefined;
const fileStore: FileStorageProvider = {
  ...files,
  async writeStream(key, stream, options) {
    const hook = key.startsWith("exports/") ? beforeZip : undefined;
    if (hook) beforeZip = undefined;
    await hook?.();
    return files.writeStream(key, stream, options);
  },
  async delete(key) {
    if (deletesFail) throw new Error("storage unavailable");
    return files.delete(key);
  },
};
const { stack, member, statusOf, requestExport, runExports, jobOf, tokensOf } = dataRightsSuite({
  fileStore,
  withoutDefaultHooks: true,
  jobs: { consumerLane: "worker" },
});

let alice: Account;
beforeEach(async () => {
  deletesFail = false;
  beforeZip = undefined;
  files.clear();
  alice = await member({ tenants: [newTenantId()] });
});

const zips = () => files.keys().filter((key) => key.includes("exports/"));
const zipKey = (jobId: string) => `exports/${alice.tenantId}/${jobId}.zip`;
const erase = () => updateUserLifecycle(stack.db, alice.id, { status: Deleted });
const dueForDeletion = () =>
  updateUserLifecycle(stack.db, alice.id, {
    status: DeletionRequested,
    gracePeriodEnd: aMinuteAgo(),
  });
const forget = () =>
  stack.http.writeOk(UserDataRightsHandlers.runForgetCleanup, {}, TestUsers.systemAdmin);

async function exportedZip() {
  const jobId = await requestExport(alice);
  await stack.drainJobs();
  const { status, downloadStorageKey } = await jobOf(jobId);
  expect([status, downloadStorageKey]).toEqual([EXPORT_JOB_STATUS.Done, zipKey(jobId)]);
  expect(zips()).toEqual([zipKey(jobId)]);
  return jobId;
}

const ERASED = { status: EXPORT_JOB_STATUS.Failed, errorMessage: EXPORT_JOB_ERROR_USER_ERASED };
async function expectNoExportLeft(jobId: string) {
  expect(await jobOf(jobId)).toMatchObject({ ...ERASED, downloadStorageKey: null });
  expect(zips()).toEqual([]);
  expect(await statusOf(alice)).toBe(Deleted);
  await stack.drainJobs();
  expect(zips()).toEqual([]);
}

describe("a finished export", () => {
  test("goes with the person in the scheduled forget run", async () => {
    const jobId = await exportedZip();
    await dueForDeletion();
    await stack.jobRunner?.dispatch(UserDataRightsJobs.runForgetCleanup, {});
    await stack.drainJobs();
    expect(await statusOf(alice)).toBe(Deleted);
    expect(zips()).toEqual([]);
    expect((await jobOf(jobId)).downloadStorageKey).toBeNull();
  });

  test("that cannot be deleted keeps the person due; the next run finishes both", async () => {
    const jobId = await exportedZip();
    await dueForDeletion();
    deletesFail = true;
    const { id: userId, tenantId } = alice;
    expect(await forget()).toMatchObject({
      processedUserIds: [],
      errors: expect.arrayContaining([
        expect.objectContaining({ userId, entityName: "export-job", tenantId }),
      ]),
    });
    expect(await statusOf(alice)).toBe(DeletionRequested);
    expect(zips()).toEqual([zipKey(jobId)]);
    expect((await jobOf(jobId)).downloadStorageKey).toBe(zipKey(jobId));

    deletesFail = false;
    expect(await forget()).toMatchObject({ processedUserIds: [userId], errorCount: 0 });
    expect(await statusOf(alice)).toBe(Deleted);
    expect(zips()).toEqual([]);
    expect((await jobOf(jobId)).downloadStorageKey).toBeNull();
  });

  test("of an erased person is cleaned up at once, not only when it expires", async () => {
    const jobId = await exportedZip();
    const { expiresAt } = await jobOf(jobId);
    expect(expiresAt?.epochMilliseconds).toBeGreaterThan(Date.now());
    await erase();
    expect((await runExports()).cleanedJobIds).toContain(jobId);
    expect(zips()).toEqual([]);
    expect((await jobOf(jobId)).downloadStorageKey).toBeNull();
  });
});

describe("an open export", () => {
  test("is failed by the forget run and never built", async () => {
    const jobId = await requestExport(alice);
    expect((await jobOf(jobId)).status).toBe(EXPORT_JOB_STATUS.Pending);
    await dueForDeletion();
    await forget();
    await expectNoExportLeft(jobId);
    expect(await tokensOf(jobId)).toEqual([]);
  });

  test("of an erased person is refused before anything is written", async () => {
    const jobId = await requestExport(alice);
    await erase();
    let written = false;
    beforeZip = async () => {
      written = true;
    };
    expect(await runExports()).toMatchObject({ completedJobIds: [], failedJobIds: [] });
    expect(written).toBe(false);
    expect((await jobOf(jobId)).startedAt).toBeNull();
    await expectNoExportLeft(jobId);
  });

  test("whose ZIP is finished only after the forget run ends without ZIP and token", async () => {
    const jobId = await requestExport(alice);
    await dueForDeletion();
    let duringWrite: unknown;
    beforeZip = async () => {
      await forget();
      duringWrite = await jobOf(jobId);
    };
    expect((await runExports()).tokenByJobId.size).toBe(0);
    expect(duringWrite).toMatchObject({ ...ERASED, downloadStorageKey: zipKey(jobId) });
    await expectNoExportLeft(jobId);
    expect(await tokensOf(jobId)).toEqual([]);
  });

  test("notices an erasure during the write that no forget run saw", async () => {
    const jobId = await requestExport(alice);
    beforeZip = erase;
    expect((await runExports()).completedJobIds).toEqual([]);
    expect(beforeZip).toBeUndefined();
    await expectNoExportLeft(jobId);
    expect(await tokensOf(jobId)).toEqual([]);
  });

  test("erased just before it is done sends no mail, and its token is expired", async () => {
    const jobId = await requestExport(alice);
    await dueForDeletion();
    let forgotten = false;
    const db = interceptStatements(stack.db, async (statement) => {
      if (forgotten || !statement.includes("read_export_download_tokens")) return;
      forgotten = true;
      await forget();
    });
    const now = Temporal.Now.instant();
    const mails: string[] = [];
    const send = async (mail: { readonly jobId: string }) => void mails.push(mail.jobId);
    const result = await runExports({
      db,
      now,
      appExportDownloadUrl: "https://app.example.com/export",
      sendExportReadyEmail: send,
      sendExportFailedEmail: send,
    });
    expect(result).toMatchObject({ completedJobIds: [], failedJobIds: [] });
    expect(forgotten).toBe(true);
    expect(mails).toEqual([]);
    await expectNoExportLeft(jobId);
    const [token, ...others] = await tokensOf(jobId);
    expect(others).toEqual([]);
    expect(token?.expiresAt.epochMilliseconds).toBeLessThanOrEqual(now.epochMilliseconds);
  });

  test.each([[Restricted], [DeletionRequested]])(
    "of a %s person is still built",
    async (status) => {
      const jobId = await requestExport(alice);
      await updateUserLifecycle(stack.db, alice.id, { status });
      await stack.drainJobs();
      expect((await jobOf(jobId)).status).toBe(EXPORT_JOB_STATUS.Done);
      expect(zips()).toEqual([zipKey(jobId)]);
    },
  );
});

describe("the link of an erased person answers like an unknown one and records nothing", () => {
  const query = UserDataRightsQueries.downloadByToken;
  const admin = TestUsers.systemAdmin;
  const errorOf = async (token: string) => {
    const { httpStatus, code, i18nKey } = await stack.http.queryErr(query, { token }, admin);
    return { httpStatus, code, i18nKey };
  };
  const urlOf = async (token: string) =>
    (await stack.http.queryOk<{ url: string }>(query, { token }, admin)).url;
  const reasonOf = async (token: string) => (await errorOf(token)).i18nKey ?? "no reason";
  const zipUrl = (jobId: string) => `memory://${zipKey(jobId)}?expires=`;

  test.each([
    ["a valid", 0, urlOf, zipUrl],
    ["an expired", 30, reasonOf, () => "userDataRights.errors.download.expired"],
  ] as const)("%s link", async (_link, daysAgo, answerBefore, expected) => {
    const jobId = await requestExport(alice);
    const { tokenByJobId } = await runExports({ now: inDays(-daysAgo) });
    const token = tokenByJobId.get(jobId) ?? "no token";
    expect(await answerBefore(token)).toStartWith(expected(jobId));
    const attempts = () => selectMany(stack.db, downloadAttemptsTable, { jobId });
    const attemptsBefore = await attempts();

    await erase();
    const unknown = {
      httpStatus: 404,
      code: "not_found",
      i18nKey: "userDataRights.errors.download.notFound",
    };
    expect(await errorOf(token)).toEqual(unknown);
    expect(await errorOf("not-a-real-token")).toEqual(unknown);
    expect(await attempts()).toEqual(attemptsBefore);
    await stack.drainJobs();
  });
});

/** `before` sees each SQL statement `target` is about to run. */
function interceptStatements<T extends object>(
  target: T,
  before: (statement: string) => Promise<void>,
): T {
  return new Proxy(target, {
    get(object, property) {
      const value: unknown = Reflect.get(object, property, object);
      const hasMembers =
        typeof value === "function" || (typeof value === "object" && value !== null);
      if (property === "$client" && hasMembers) return interceptStatements(value, before);
      if (typeof value !== "function") return value;
      if (property !== "unsafe") return value.bind(object);
      return async (statement: string, params?: unknown[]) => {
        await before(statement);
        return Reflect.apply(value, object, [statement, params]);
      };
    },
  });
}

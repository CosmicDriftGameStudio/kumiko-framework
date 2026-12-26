// One pass of the export worker: from a pending job to a ZIP with its token and mail, what it does
// about jobs that crashed or failed, and how it cleans up expired bundles.
import { beforeEach, describe, expect, spyOn, test } from "bun:test";
import { spawn } from "node:child_process";
import { access, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import type { TenantId } from "@cosmicdrift/kumiko-framework/engine";
import {
  createInMemoryFileProvider,
  type FileStorageProvider,
} from "@cosmicdrift/kumiko-framework/files";
import { localeDe } from "@cosmicdrift/kumiko-locale-de";
import { seedRow, storedEvents } from "@cosmicdrift/kumiko-testing/helpers";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import type { Account } from "../../__tests__/account-stage.ts";
import { createConfigResolver } from "../../config/index.ts";
import { deliveryAttemptsTable } from "../../delivery/tables.ts";
import {
  EXPORT_CLEANUP_BACKLOG_AGE_METRIC,
  EXPORT_CLEANUP_LAST_RUN_TIMESTAMP_METRIC,
} from "../export-storage-cleanup.ts";
import type { RunExportJobsArgs } from "../run-export-jobs.ts";
import { exportDownloadTokensTable } from "../schema/download-token.ts";
import { EXPORT_JOB_STATUS, exportJobsTable } from "../schema/export-job.ts";
import { hashDownloadToken } from "../token-helpers.ts";
import {
  aMinuteAgo,
  dataRightsSuite,
  inDays,
  type MemberOptions,
  newTenantId,
  tokenOf,
} from "./data-rights-stage.ts";

const { Pending, Running, Done, Failed } = EXPORT_JOB_STATUS;
const DOWNLOAD_PAGE = "https://app.example.com/user-export/by-token";
const HOUR = 1 / 24;
const YEAR = 365;

const store = createInMemoryFileProvider();
const { stack, member, storedFile, requestExport, runExports, jobOf, tokensOf, changeJob } =
  dataRightsSuite({ fileStore: store });
beforeEach(() => store.clear());

const zipKey = (tenantId: TenantId, jobId: string) => `exports/${tenantId}/${jobId}.zip`;

async function pendingJob(fields: MemberOptions = {}) {
  const user = await member({ tenants: [newTenantId()], ...fields });
  const jobId = await requestExport(user);
  return { user, jobId, key: zipKey(user.tenantId, jobId) };
}

/** A job with a ZIP in the store that looks as if an earlier pass had left it. */
async function jobWithZip(changes: Readonly<Record<string, unknown>>) {
  const job = await pendingJob();
  await store.write(job.key, new Uint8Array([1, 2, 3]));
  await changeJob(job.jobId, { downloadStorageKey: job.key, ...changes });
  return job;
}
const doneJob = (expiredForDays: number) => {
  const at = inDays(-expiredForDays);
  return jobWithZip({ status: Done, startedAt: at, completedAt: at, expiresAt: at });
};

const failingDelete = async (): Promise<FileStorageProvider> => ({
  ...store,
  delete: async () => {
    throw new Error("storage delete failure");
  },
});

function recordedMetrics() {
  const values = new Map<string, number>();
  const metrics: RunExportJobsArgs["metrics"] = {
    inc() {},
    observe() {},
    set: (name, value) => void values.set(name, value),
  };
  return { values, metrics };
}

/** A token row without events makes the token rotation fail, and with it the job. */
async function brokenJob(fields?: MemberOptions) {
  const job = await pendingJob(fields);
  const { tenantId } = job.user;
  const row = { tenantId, jobId: job.jobId, tokenHash: "existing-hash", version: 1 };
  await seedRow(
    stack.db,
    exportDownloadTokensTable,
    { ...row, issuedAt: Temporal.Now.instant(), expiresAt: inDays(7) },
    { projectionOnly: "token row without events makes the worker's token rotation fail" },
  );
  return job;
}

/** Opened by a foreign unzip tool, so that everybody can read their export. */
async function withUnzipped(key: string, check: (root: string) => Promise<void>) {
  const directory = await mkdtemp(join(tmpdir(), "kumiko-export-test-"));
  try {
    const zip = join(directory, "out.zip");
    const root = join(directory, "out");
    await writeFile(zip, await store.read(key));
    await new Promise<void>((resolve, reject) => {
      const unzip = spawn("unzip", ["-d", root, zip]);
      unzip.on("close", (code) =>
        code === 0 ? resolve() : reject(new Error(`unzip exit ${code}`)),
      );
      unzip.on("error", reject);
    });
    await check(root);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
const bundleIn = async (root: string) =>
  JSON.parse(await readFile(join(root, "bundle.json"), "utf8"));

describe("a pending job", () => {
  test("becomes a ZIP that any unzip tool opens, and a second pass leaves it alone", async () => {
    const { user, jobId, key } = await pendingJob();
    expect(await runExports()).toMatchObject({ completedJobIds: [jobId], errors: [] });
    const { bytesWritten, ...job } = await jobOf(jobId);
    expect(job).toMatchObject({
      status: Done,
      downloadStorageKey: key,
      expiresAt: expect.any(Temporal.Instant),
    });
    expect(bytesWritten).toBeGreaterThan(0);
    await withUnzipped(key, async (root) => {
      const { userId, generatedAt } = await bundleIn(root);
      expect(userId).toBe(user.id);
      expect(generatedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    });

    const { completedJobIds, failedJobIds, tokenByJobId } = await runExports();
    expect([completedJobIds, failedJobIds, tokenByJobId.size]).toEqual([[], [], 0]);
    expect(await tokensOf(jobId)).toHaveLength(1);
  });

  test("gets a token stored only as its hash; done again, the token is replaced", async () => {
    const { jobId } = await pendingJob();
    const tokenAfterPass = async () => {
      const token = (await runExports()).tokenByJobId.get(jobId) ?? "";
      expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
      const [row, ...others] = await tokensOf(jobId);
      expect(others).toEqual([]);
      expect(row).toMatchObject({
        tokenHash: await hashDownloadToken(token),
        lastUsedAt: null,
        useCount: 0,
      });
      expect(row?.expiresAt.toString()).toBe((await jobOf(jobId)).expiresAt?.toString() ?? "");
      return { token, id: row?.id };
    };
    const tokenEvents = async () =>
      (await storedEvents(stack.db, { aggregateType: "export-download-token" })).map(
        ({ type }) => type,
      );
    const first = await tokenAfterPass();
    expect(await tokenEvents()).toEqual(["export-download-token.created"]);

    await changeJob(jobId, { status: Pending });
    const second = await tokenAfterPass();
    expect(second.token).not.toBe(first.token);
    expect(second.id).toBe(first.id);
    const [created, ...updates] = await tokenEvents();
    expect(created).toBe("export-download-token.created");
    expect(new Set(updates)).toEqual(new Set(["export-download-token.updated"]));
  });

  test("is done once by two workers at the same time", async () => {
    const { jobId, key } = await pendingJob();
    const passes = await Promise.all([runExports(), runExports()]);
    expect(passes.flatMap(({ completedJobIds }) => completedJobIds)).toEqual([jobId]);
    expect(passes.flatMap(({ failedJobIds }) => failedJobIds)).toEqual([]);
    expect(await jobOf(jobId)).toMatchObject({ status: Done, downloadStorageKey: key });
    expect(await store.exists(key)).toBe(true);
  });

  test("that cannot even be checked is left; the next one and the cleanup still run", async () => {
    const broken = await pendingJob();
    const healthy = await pendingJob();
    await changeJob(broken.jobId, { userId: "not-a-uuid" });
    const { values, metrics } = recordedMetrics();
    expect(await runExports({ metrics })).toMatchObject({
      completedJobIds: [healthy.jobId],
      failedJobIds: [],
    });
    expect(values.has(EXPORT_CLEANUP_LAST_RUN_TIMESTAMP_METRIC)).toBe(true);
    expect((await jobOf(broken.jobId)).status).toBe(Pending);
  });

  test("without any, there is no token either", async () => {
    const { completedJobIds, tokenByJobId } = await runExports();
    expect([completedJobIds, tokenByJobId.size]).toEqual([[], 0]);
    expect(await selectMany(stack.db, exportDownloadTokensTable)).toEqual([]);
  });
});

describe("the files of the person", () => {
  test("are in the ZIP, from the store of each tenant, which is built once per pass", async () => {
    const tenants = [newTenantId(), newTenantId()] as const;
    const [tenantA, tenantB] = tenants;
    const alice = await pendingJob({ tenants });
    const bob = await pendingJob({ tenants: [tenantA] });
    const inA = await storedFile(alice.user, tenantA, "report.pdf");
    const inB = await storedFile(alice.user, tenantB, "report.pdf");
    const storeOfB = createInMemoryFileProvider();
    await storeOfB.write(inB.storageKey, new Uint8Array([20, 21]));
    await store.delete(inB.storageKey);
    const built: TenantId[] = [];
    const buildStorageProvider = async (tenantId: TenantId) => {
      built.push(tenantId);
      return tenantId === tenantB ? storeOfB : store;
    };

    const { completedJobIds, errors } = await runExports({ buildStorageProvider });
    expect(errors).toEqual([]);
    expect([...completedJobIds].sort()).toEqual([alice.jobId, bob.jobId].sort());
    expect(built.sort()).toEqual([...tenants].sort());
    await withUnzipped(alice.key, async (root) => {
      const { fileRefs } = await bundleIn(root);
      const bytesOf = async (path: string) => [...(await readFile(join(root, path)))];
      const [pathA, pathB] = [
        `files/${tenantA}/${inA.id}-report.pdf`,
        `files/${tenantB}/${inB.id}-report.pdf`,
      ];
      expect(fileRefs.map(({ zipPath }: { zipPath: string }) => zipPath).sort()).toEqual(
        [pathA, pathB].sort(),
      );
      expect(await bytesOf(pathA)).toEqual([1, 2, 3, 4]);
      expect(await bytesOf(pathB)).toEqual([20, 21]);
    });
  });

  test("stay inside the ZIP whatever their name is", async () => {
    const { user, key } = await pendingJob();
    await storedFile(user, user.tenantId, "../../etc/passwd");
    expect((await runExports()).errors).toEqual([]);
    await withUnzipped(key, async (root) => {
      const [{ zipPath }] = (await bundleIn(root)).fileRefs;
      expect(zipPath).toStartWith("files/");
      expect(zipPath).not.toContain("..");
      await expect(access(join(root, "..", "..", "etc", "passwd"))).rejects.toThrow();
      expect([...(await readFile(join(root, zipPath)))]).toEqual([1, 2, 3, 4]);
    });
  });

  test("fail the job with a clear message when one is missing in the store", async () => {
    const { user, jobId } = await pendingJob();
    await store.delete((await storedFile(user)).storageKey);
    const message = expect.stringContaining("in-memory file not found");
    expect(await runExports()).toMatchObject({
      completedJobIds: [],
      failedJobIds: [jobId],
      errors: [{ message }],
    });
    expect(await jobOf(jobId)).toMatchObject({ status: Failed, errorMessage: message });
  });
});

describe("a running job", () => {
  const runningFor = (minutes: number) => ({
    status: Running,
    startedAt: inDays((-minutes / 60) * HOUR),
  });

  test.each([[45], [120]])("of %d minutes has crashed and fails", async (minutes) => {
    const { jobId } = await pendingJob();
    await changeJob(jobId, runningFor(minutes));
    expect((await runExports()).staleFailedJobIds).toEqual([jobId]);
    const { status, errorMessage } = await jobOf(jobId);
    expect(status).toBe(Failed);
    expect(errorMessage).toMatch(/stale: worker crashed/i);
  });

  test("of a minute goes on", async () => {
    const { jobId } = await pendingJob();
    await changeJob(jobId, { status: Running, startedAt: aMinuteAgo() });
    expect((await runExports()).staleFailedJobIds).toEqual([]);
    expect((await jobOf(jobId)).status).toBe(Running);
  });

  test("that crashed after writing its ZIP loses the ZIP in the same pass", async () => {
    const { jobId, key } = await jobWithZip(runningFor(120));
    expect(await runExports()).toMatchObject({
      staleFailedJobIds: [jobId],
      cleanedJobIds: [jobId],
    });
    expect(await store.exists(key)).toBe(false);
    expect(await jobOf(jobId)).toMatchObject({ status: Failed, downloadStorageKey: null });
  });
});

describe("the cleanup", () => {
  const failedJob = () =>
    jobWithZip({ status: Failed, startedAt: inDays(-YEAR), completedAt: inDays(-YEAR) });

  test.each([
    ["an expired", Done, () => doneJob(YEAR)],
    ["a failed", Failed, failedJob],
  ] as const)(
    "removes the ZIP of %s job; a failing store is retried",
    async (_job, status, job) => {
      const { jobId, key } = await job();
      const failing = recordedMetrics();
      const { metrics } = failing;
      const failed = await runExports({ buildStorageProvider: failingDelete, metrics });
      expect(failed.cleanedJobIds).toEqual([]);
      expect(await store.exists(key)).toBe(true);
      expect((await jobOf(jobId)).downloadStorageKey).toBe(key);
      expect(failing.values.get(EXPORT_CLEANUP_BACKLOG_AGE_METRIC)).toBeGreaterThan(0);

      const now = Temporal.Now.instant();
      const working = recordedMetrics();
      const cleaned = await runExports({ now, metrics: working.metrics });
      expect(cleaned.cleanedJobIds).toEqual([jobId]);
      expect(await store.exists(key)).toBe(false);
      expect(await jobOf(jobId)).toMatchObject({ status, downloadStorageKey: null });
      expect(Object.fromEntries(working.values)).toMatchObject({
        [EXPORT_CLEANUP_BACKLOG_AGE_METRIC]: 0,
        [EXPORT_CLEANUP_LAST_RUN_TIMESTAMP_METRIC]: now.epochMilliseconds / 1000,
      });
    },
  );

  test("keeps a ZIP that expired an hour ago, for downloads under way", async () => {
    const { key } = await doneJob(HOUR);
    expect((await runExports()).cleanedJobIds).toEqual([]);
    expect(await store.exists(key)).toBe(true);
  });
});

describe("the mail to the person", () => {
  type Mail = {
    readonly jobId: string;
    readonly downloadUrl?: string;
    readonly userTimeZone?: string | null;
  };
  /** `failFor` is the job whose mail cannot be sent. */
  function mailbox(failFor?: string) {
    const mails: Mail[] = [];
    const send = async (mail: Mail) => {
      mails.push(mail);
      if (mail.jobId === failFor) throw new Error("mail server down");
    };
    return {
      mails,
      callbacks: {
        sendExportReadyEmail: send,
        sendExportFailedEmail: send,
        appExportDownloadUrl: DOWNLOAD_PAGE,
      },
    };
  }
  const recipient = ({ user, jobId }: { user: Account; jobId: string }) => ({
    userId: user.id,
    userEmail: user.email,
    jobId,
  });

  test("gives the times in the tenant's zone to a person without a profile zone", async () => {
    await pendingJob();
    const { mails, callbacks } = mailbox();
    const appOverrides = new Map([["tenant:config:timezone", "Europe/Berlin"]]);
    await runExports({ ...callbacks, configResolver: createConfigResolver({ appOverrides }) });
    expect(mails).toMatchObject([{ userTimeZone: "Europe/Berlin" }]);
  });

  test("has the download link with the token", async () => {
    const job = await pendingJob();
    const { mails, callbacks } = mailbox();
    const { tokenByJobId } = await runExports(callbacks);
    expect(mails).toMatchObject([recipient(job)]);
    expect(tokenOf(mails[0]?.downloadUrl, DOWNLOAD_PAGE)).toBe(
      tokenByJobId.get(job.jobId) ?? "no token",
    );
  });

  test("has the reason when the job failed, as it does without a token", async () => {
    const job = await brokenJob();
    const { mails, callbacks } = mailbox();
    expect(await runExports(callbacks)).toMatchObject({
      completedJobIds: [],
      failedJobIds: [job.jobId],
    });
    const errorMessage = expect.stringContaining("Token-Creation failed");
    expect(mails).toMatchObject([{ ...recipient(job), errorMessage }]);
    expect(await jobOf(job.jobId)).toMatchObject({ status: Failed, errorMessage });
  });

  describe.each([
    ["done", pendingJob, Done],
    ["failed", brokenJob, Failed],
  ] as const)("about a %s job", (_outcome, job, status) => {
    test("is optional, and left out for an account without an address", async () => {
      const { jobId } = await job();
      await runExports();
      expect((await jobOf(jobId)).status).toBe(status);

      const withoutAddress = await job({ email: "" });
      const { mails, callbacks } = mailbox();
      await runExports(callbacks);
      expect((await jobOf(withoutAddress.jobId)).status).toBe(status);
      expect(mails).toEqual([]);
    });

    test("that cannot be sent is a warning; the next job is still handled", async () => {
      const jobIds = [(await job()).jobId, (await job()).jobId];
      const { mails, callbacks } = mailbox(jobIds[0]);
      const warnings = spyOn(console, "warn").mockImplementation(() => {});
      await runExports(callbacks);
      expect(warnings).toHaveBeenCalledWith(expect.stringContaining("err=mail server down"));
      warnings.mockRestore();
      expect(mails.map(({ jobId }) => jobId).sort()).toEqual([...jobIds].sort());
      const jobs = await selectMany<{ status: string }>(stack.db, exportJobsTable);
      expect(jobs.map((row) => row.status)).toEqual([status, status]);
    });
  });

  test("cannot be sent at all while the app gives no download page", async () => {
    await pendingJob();
    const { sendExportReadyEmail } = mailbox().callbacks;
    await expect(runExports({ sendExportReadyEmail })).rejects.toThrow(
      "appExportDownloadUrl is missing",
    );
  });
});

describe("the registered job", () => {
  const email = "alice@example.com";
  const production = dataRightsSuite({
    fileStore: store,
    delivery: { resolveEmail: async () => email },
    rights: { appExportDownloadUrl: DOWNLOAD_PAGE, mailDefaults: { appName: "Acme" } },
    features: [localeDe()],
  });

  test("mails the link in the person's language and leaves no trace of the token", async () => {
    const alice = await production.member({ email, locale: "de", tenants: [newTenantId()] });
    const jobId = await production.requestExport(alice);
    const before = (await storedEvents(production.stack.db, {})).length;
    await production.runExportJob();
    const { bytesWritten, ...job } = await production.jobOf(jobId);
    expect(job).toMatchObject({ status: Done, errorMessage: null });
    expect(bytesWritten).toBeGreaterThan(0);

    const [mail, ...others] = production.sent;
    expect(others).toEqual([]);
    expect(mail?.to).toBe(email);
    expect(mail?.subject).toContain("Dein Datenexport ist bereit");
    expect(mail?.html).toContain(DOWNLOAD_PAGE);
    const token = /#token(?:=|&#x3D;)([^&"'\s<]+)/.exec(mail?.html ?? "")?.[1] ?? "";
    expect(token).toHaveLength(43);
    const events = (await storedEvents(production.stack.db, {})).slice(before);
    const attempts = await selectMany(production.stack.db, deliveryAttemptsTable);
    expect(attempts).toHaveLength(1);
    const traces = JSON.stringify([events, attempts], (_key, value) =>
      typeof value === "bigint" ? value.toString() : value,
    );
    expect(traces).not.toContain(token);
    expect(traces).not.toContain(email);
  });
});

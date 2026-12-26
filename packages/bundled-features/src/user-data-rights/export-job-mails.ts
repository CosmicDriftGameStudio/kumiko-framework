import { fetchOne } from "@cosmicdrift/kumiko-framework/db";
import { errorMessageOf } from "@cosmicdrift/kumiko-types/type-guards";
import { zoneOfTenant } from "../delivery/index.ts";
import { decryptStoredUserEmail, recipientTimeZone } from "../shared/index.ts";
import { userTable } from "../user/index.ts";
import type { DoneExport, ExportPass, JobRow } from "./run-export-jobs.ts";

export const MISSING_DOWNLOAD_URL_MESSAGE =
  "user-data-rights: sendExportReadyEmail is set but appExportDownloadUrl is missing, configure both together";

type ExportMailCallback = "sendExportReadyEmail" | "sendExportFailedEmail";

export async function notifyExportReady(
  pass: ExportPass,
  job: JobRow,
  done: DoneExport,
): Promise<void> {
  const { sendExportReadyEmail: send, appExportDownloadUrl } = pass;
  // skip: notification is optional
  if (!send) return;
  await notifyBestEffort("sendExportReadyEmail", job, async () => {
    const recipient = await loadRecipient(pass, job, "sendExportReadyEmail");
    // skip: no user email, loadRecipient already warned
    if (!recipient) return;
    if (!appExportDownloadUrl) {
      throw new Error(MISSING_DOWNLOAD_URL_MESSAGE);
    }
    await send({
      ...recipient,
      downloadUrl: `${appExportDownloadUrl}#token=${encodeURIComponent(done.tokenPlain)}`,
      expiresAt: done.expiresAt.toString(),
      bytesWritten: done.bytesWritten,
    });
  });
}

export async function notifyExportFailed(
  pass: ExportPass,
  job: JobRow,
  errorMessage: string,
): Promise<void> {
  const { sendExportFailedEmail: send } = pass;
  // skip: notification is optional
  if (!send) return;
  await notifyBestEffort("sendExportFailedEmail", job, async () => {
    const recipient = await loadRecipient(pass, job, "sendExportFailedEmail");
    // skip: no user email, loadRecipient already warned
    if (!recipient) return;
    await send({ ...recipient, errorMessage });
  });
}

// A notification failure must not abort the batch: the job has already left pending, so a rerun
// would not find it. console.warn because the worker arguments carry no AppContext.log.
async function notifyBestEffort(
  callbackName: ExportMailCallback,
  job: JobRow,
  notify: () => Promise<void>,
): Promise<void> {
  try {
    await notify();
  } catch (err) {
    // biome-ignore lint/suspicious/noConsole: operator-visibility for email-send-failure
    console.warn(
      `[user-data-rights:run-export-jobs] ${callbackName} failed jobId=${job.id} userId=${job.userId} err=${errorMessageOf(err)}`,
    );
  }
}

// Reads directly from the database because the worker's AppContext has no
// queryAs. userTable.id is globally unique and a user has one row under its home
// tenant, so no tenantId filter is needed.
async function loadRecipient(pass: ExportPass, job: JobRow, callbackName: ExportMailCallback) {
  const { db, registry, configResolver } = pass;
  const row = await fetchOne<{
    email: string | null;
    locale: string | null;
    timezone: string | null;
  }>(db, userTable, {
    id: job.userId,
  });
  const email = row?.email
    ? await decryptStoredUserEmail(row.email, "user-data-rights:export-ready")
    : null;
  if (email === null) {
    // Skip instead of throwing: the job keeps its status and stays visible through
    // export-status.query.
    // biome-ignore lint/suspicious/noConsole: operator-visibility for missing-user edge-case
    console.warn(
      `[user-data-rights:run-export-jobs] userId=${job.userId} hat kein userEmail — ${callbackName} skipped`,
    );
    return null;
  }
  return {
    userId: job.userId,
    userEmail: email,
    userLocale: row?.locale ?? null,
    userTimeZone: recipientTimeZone(
      row ?? {},
      await zoneOfTenant(db, registry, configResolver, job.requestedFromTenantId, job.userId),
    ),
    requestedAt: job.requestedAt.toString(),
    tenantId: job.requestedFromTenantId,
    jobId: job.id,
  };
}

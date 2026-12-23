import type { DbRunner } from "@cosmicdrift/kumiko-framework/db";
import { createEventStoreExecutor } from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  type TenantId,
  type UserDataStorageProvider,
} from "@cosmicdrift/kumiko-framework/engine";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import type { getTemporal } from "@cosmicdrift/kumiko-framework/time";
import type { ExportBundleRef } from "./db/queries/export-jobs.ts";
import type { JobRow } from "./run-export-jobs.ts";
import { EXPORT_JOB_STATUS, exportJobEntity, exportJobsTable } from "./schema/export-job.ts";

type Instant = InstanceType<ReturnType<typeof getTemporal>["Instant"]>;

const crud = createEventStoreExecutor(exportJobsTable, exportJobEntity, {
  entityName: "export-job",
});

// `crud.update` requires a TenantDb for event-store stream lookup. Export jobs are tenant-agnostic
// (one job per userId), so system mode bypasses the automatic tenant filter while
// `requestedFromTenantId` preserves stream identity and keeps the stream counter consistent.
export function systemTenantDb(db: DbRunner, tenantId: TenantId) {
  return createTenantDb({
    db,
    tenantId,
    mode: "system",
    reason:
      "export jobs run per user across tenants, requestedFromTenantId keeps the stream identity",
  });
}

export function updateExportJob(
  db: DbRunner,
  job: Pick<JobRow, "id" | "version" | "requestedFromTenantId">,
  changes: Parameters<typeof crud.update>[0]["changes"],
) {
  return crud.update(
    { id: job.id, version: job.version, changes },
    createSystemUser(job.requestedFromTenantId),
    systemTenantDb(db, job.requestedFromTenantId),
  );
}

// Version-checked like the claim: false when another writer moved the job first.
export async function failExportJob(
  db: DbRunner,
  job: Pick<JobRow, "id" | "version" | "requestedFromTenantId">,
  now: Instant,
  errorMessage: string,
): Promise<boolean> {
  const result = await updateExportJob(db, job, {
    status: EXPORT_JOB_STATUS.Failed,
    completedAt: now,
    errorMessage,
  });
  return result.isSuccess;
}

// Storage first, key second: a crash in between leaves a key to an absent object, which the
// next (idempotent) delete tolerates; the reverse order would orphan the ZIP with no key left
// pointing at it. Throws when the storage delete fails, so each caller picks skip or rollback.
// Takes a DbRunner so the forget run can null the key inside its per-user sub-transaction.
export async function deleteExportBundle(
  db: DbRunner,
  bundle: ExportBundleRef,
  provider: Pick<UserDataStorageProvider, "delete">,
): Promise<boolean> {
  await provider.delete(bundle.downloadStorageKey);
  return clearExportBundleKey(db, bundle);
}

// Version-checked: false when another writer moved the job first. Update errors propagate.
export async function clearExportBundleKey(
  db: DbRunner,
  bundle: ExportBundleRef,
): Promise<boolean> {
  const result = await updateExportJob(db, bundle, { downloadStorageKey: null });
  return result.isSuccess;
}

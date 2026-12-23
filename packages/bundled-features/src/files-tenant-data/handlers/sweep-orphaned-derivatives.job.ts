// Backfill/GC job for derivatives orphaned by a forget/tenant-destroy that ran
// before binary cleanup was wired into those flows. Those older runs
// left the FileRef row gone with no audit trail of what was ever forgotten —
// so this sweep works forward from the deterministic derivative-key grammar
// alone: for every key under a tenant's storage prefix that parses as a
// derivative (parseDerivativeKey), delete it only if NO fileRef row (live or
// trashed) backs its reconstructed original. A row backing the original — even
// a soft-deleted one sitting in trash — means the derivative is still
// legitimate; only genuinely unreferenced derivatives are swept.
//
// Manual trigger only (no cron) — an operator runs this once after upgrading,
// or on demand for spot-checks.
//
// Row unit for runChunkedMigration is a discovered derivative CANDIDATE KEY,
// not a tenant: one tenant's storage listing produces a variable number of
// candidates, which doesn't fit "one row -> one migrate outcome" if the row
// were a tenant. nextBatch pages tenants internally and buffers their
// candidates into a flat queue so the shared deadline/circuit-breaker/signal
// handling still applies per-key.

import { type DbRunner, selectMany } from "@cosmicdrift/kumiko-framework/db";
import { parseDerivativeKey } from "@cosmicdrift/kumiko-framework/derivatives";
import type { JobContext, TenantId } from "@cosmicdrift/kumiko-framework/engine";
import {
  assertSafeStorageKey,
  type FileProviderResolver,
  type FileStorageProvider,
  fileRefsTable,
} from "@cosmicdrift/kumiko-framework/files";
import { errorMessageOf } from "@cosmicdrift/kumiko-types/type-guards";
import * as z from "zod";
import { runChunkedMigration } from "../../shared/index.ts";
import { tenantTable } from "../../tenant/index.ts";

const DEFAULT_TENANT_PAGE_SIZE = 50;
const DEFAULT_CANDIDATE_BATCH_SIZE = 100;
const DEFAULT_MAX_FAILURES = 10;

export const sweepOrphanedDerivativesPayloadSchema = z.object({
  dryRun: z.boolean().optional(),
  batchSize: z.number().int().positive().optional(),
  maxDurationMs: z.number().int().positive().optional(),
  maxFailures: z.number().int().positive().optional(),
});

type DerivativeCandidate = {
  readonly tenantId: TenantId;
  readonly key: string;
  readonly originalKey: string;
  readonly provider: FileStorageProvider;
};

// A tenant whose storage cannot be resolved or listed is logged and left for the next run.
async function derivativeCandidatesOfTenant(
  ctx: JobContext,
  resolver: FileProviderResolver,
  tenantId: TenantId,
): Promise<readonly DerivativeCandidate[]> {
  let provider: FileStorageProvider;
  try {
    provider = await resolver(tenantId);
  } catch (err) {
    ctx.obs.log?.warn?.(
      `[files-tenant-data:sweep] no file provider resolvable for tenant=${tenantId}, skipping: ${errorMessageOf(err)}`,
    );
    return [];
  }
  let keys: readonly string[];
  try {
    keys = await provider.list(`${tenantId}/`);
  } catch (err) {
    ctx.obs.log?.warn?.(
      `[files-tenant-data:sweep] provider.list() failed for tenant=${tenantId}, skipping: ${errorMessageOf(err)}`,
    );
    return [];
  }
  return keys.flatMap((key) => {
    const parsed = parseDerivativeKey(key);
    return parsed ? [{ tenantId, key, originalKey: parsed.originalKey, provider }] : [];
  });
}

export async function sweepOrphanedDerivativesJob(
  rawPayload: Record<string, unknown>,
  ctx: JobContext,
  db: DbRunner,
): Promise<void> {
  const payload = sweepOrphanedDerivativesPayloadSchema.parse(rawPayload ?? {});
  const resolver = ctx.services._fileProviderResolver;
  if (!resolver) {
    ctx.obs.log?.warn(
      "[files-tenant-data:sweep] no _fileProviderResolver wired — nothing to sweep, skipping run",
    );
    // skip: without a resolver there is no storage to sweep
    return;
  }

  const batchSize = payload.batchSize ?? DEFAULT_CANDIDATE_BATCH_SIZE;
  const maxFailures = payload.maxFailures ?? DEFAULT_MAX_FAILURES;
  const deadline = payload.maxDurationMs
    ? Date.now() + payload.maxDurationMs
    : Number.POSITIVE_INFINITY;
  const dryRun = payload.dryRun ?? false;

  let queue: DerivativeCandidate[] = [];
  let tenantCursor: string | undefined;
  let tenantsExhausted = false;
  let dryRunWouldDelete = 0;

  const fillQueue = async (): Promise<void> => {
    while (queue.length === 0 && !tenantsExhausted) {
      const tenants = await selectMany<{ id: string }>(
        db,
        tenantTable,
        tenantCursor ? { id: { gt: tenantCursor } } : {},
        { orderBy: [{ col: "id", direction: "asc" }], limit: DEFAULT_TENANT_PAGE_SIZE },
      );
      if (tenants.length === 0) {
        tenantsExhausted = true;
        break;
      }
      tenantCursor = tenants.at(-1)?.id;
      for (const tenant of tenants) {
        // Pushed one by one: spreading a very large key listing overflows the argument limit.
        const found = await derivativeCandidatesOfTenant(ctx, resolver, tenant.id);
        for (const candidate of found) queue.push(candidate);
      }
    }
  };

  async function nextBatch(): Promise<readonly DerivativeCandidate[]> {
    await fillQueue();
    const batch = queue.slice(0, batchSize);
    queue = queue.slice(batch.length);
    return batch;
  }

  async function migrateRow(
    candidate: DerivativeCandidate,
  ): Promise<"migrated" | "skipped" | "failed"> {
    // No isDeleted filter: a soft-deleted (trashed, not yet forgotten) fileRef
    // still legitimately backs its derivatives — only an ABSENT row (forgotten,
    // or a tenant destroyed with no row left at all) makes a
    // derivative orphaned.
    const owners = await selectMany(
      db,
      fileRefsTable,
      { tenantId: candidate.tenantId, storageKey: candidate.originalKey },
      { limit: 1 },
    );
    if (owners.length > 0) return "skipped";
    // Binaries written through ctx.services.files.ref(key) (and their derive()d
    // variants) never get a fileRef row; an original still sitting in storage
    // means the derivative is not an orphan.
    if (await candidate.provider.exists(candidate.originalKey)) return "skipped";
    if (dryRun) {
      dryRunWouldDelete++;
      return "skipped";
    }
    assertSafeStorageKey(candidate.key);
    await candidate.provider.delete(candidate.key);
    return "migrated";
  }

  const outcome = await runChunkedMigration<DerivativeCandidate>({
    nextBatch,
    migrateRow,
    maxFailures,
    deadlineAt: deadline,
    signal: ctx.lifecycle.signal,
    onRowError: (candidate, err) => {
      ctx.obs.log?.warn?.(
        `[files-tenant-data:sweep] failed to delete key=${candidate.key} tenant=${candidate.tenantId}: ${errorMessageOf(err)}`,
      );
    },
  });

  ctx.obs.log?.info?.(
    `[files-tenant-data:sweep] complete dryRun=${dryRun} deleted=${outcome.migrated} wouldDelete=${dryRunWouldDelete} skipped=${outcome.skipped} failed=${outcome.failed} batches=${outcome.batchesProcessed} stoppedReason=${outcome.stoppedReason}`,
  );
}

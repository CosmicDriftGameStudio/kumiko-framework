import {
  distinctSubjects,
  type KmsAdapter,
  ownKeyFields,
  subjectIdToKey,
} from "@cosmicdrift/kumiko-framework/crypto";
import {
  type createEventStoreExecutor,
  type DbRunner,
  nullBlindIndexesForSubject,
} from "@cosmicdrift/kumiko-framework/db";
import type {
  EntityDefinition,
  EntityId,
  Registry,
  SessionUser,
  TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { deleteSnapshotsReachingSubject } from "@cosmicdrift/kumiko-framework/event-store";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import { createFallbackLogger } from "@cosmicdrift/kumiko-framework/logging";
import {
  purgeSearchDocumentsAfterConsumerTurn,
  type SearchAdapter,
} from "@cosmicdrift/kumiko-framework/search";
import { errorKindOf, runInSubTransaction } from "../shared/index.ts";
import { eraseNotesOfDeletedRow } from "./erase-notes-of-deleted-row.ts";

const log = createFallbackLogger("data-retention");

type ForgetRowArgs = {
  readonly db: DbRunner;
  readonly executor: ReturnType<typeof createEventStoreExecutor>;
  readonly entity: EntityDefinition;
  readonly entityName: string;
  readonly tenantId: TenantId;
  readonly systemUser: SessionUser;
  readonly rowId: EntityId;
  readonly row: Record<string, unknown>;
  readonly kms: KmsAdapter | undefined;
  readonly registry: Registry;
  readonly cause?: RowForgetCause;
  readonly searchAdapter?: SearchAdapter;
};

// Erases the row's own recordOwned/self-pii subject key(s) + sweeps their
// blind indexes. Called from INSIDE the same sub-transaction as the row's forget
// (see forgetRowAndEraseKeys) — an eraseKey throw rolls the forget back too,
// same crash-safety contract as run-forget-cleanup.ts (eraseKey is
// contractually idempotent per KmsAdapter, so a retried run re-erases safely).
async function eraseHardDeletedRowKeys(
  args: ForgetRowArgs,
  tx: DbRunner,
  cause: RowForgetCause,
): Promise<void> {
  // The forget already removed the projection row, so the subject purge below can no longer find
  // this row to drop its search document; it is removed by id here.
  if (args.searchAdapter) {
    await args.searchAdapter.remove(args.tenantId, args.entityName, String(args.row["id"]));
  }
  // skip: no KMS adapter, so there are no per-subject keys to erase
  if (!args.kms) return;
  const subjects = distinctSubjects(
    ownKeyFields(args.entity, args.entityName, args.tenantId, args.row).map((f) => f.subject),
  );
  for (const subject of subjects) {
    const subjectKey = subjectIdToKey(subject);
    await args.kms.eraseKey(subject, {
      requestId: `${cause.requestPrefix}:${args.entityName}:${String(args.row["id"])}`,
      eraseReason: cause.eraseReason,
    });
    await nullBlindIndexesForSubject(tx, args.registry.features, subjectKey);
    // Snapshots may hold decrypted state and search documents the plaintext of the erased subject.
    await deleteSnapshotsReachingSubject(tx, subjectKey);
    if (args.searchAdapter) {
      await purgeSearchDocumentsAfterConsumerTurn(
        tx,
        args.registry.features,
        args.searchAdapter,
        subjectKey,
        subject,
      );
    }
  }
}

export type RowForgetCause = { readonly requestPrefix: string; readonly eraseReason: string };

const RETENTION_HARD_DELETE_CAUSE: RowForgetCause = {
  requestPrefix: "data-retention:hardDelete",
  eraseReason: "data-retention:hardDelete",
};

// Shared by both hardDelete paths (with and without file fields) so the erase-after-forget ordering can't be
// forgotten on either one. Wraps the executor's own forget() (which already
// opens its own nested savepoints) in one sub-transaction that also covers
// eraseKey + the blind-index sweep — a KMS failure rolls the whole row back,
// not just the forget. The retention job hands in a pool connection, so this
// must open a real BEGIN there; a savepoint-if-supported helper would run
// unconfined and leave the row gone with its key still live.
export async function forgetRowAndEraseKeys(
  args: ForgetRowArgs,
): Promise<{ readonly isSuccess: boolean; readonly error?: { readonly message: string } }> {
  const cause = args.cause ?? RETENTION_HARD_DELETE_CAUSE;
  return runInSubTransaction(args.db, async (sp) => {
    const tdb = createTenantDb({
      db: sp,
      tenantId: args.tenantId,
      mode: "system",
      reason:
        "retention sweep or tenant destruction forgets one row as its owning tenant, outside any request scope",
    });
    const result = await args.executor.forget({ id: args.rowId }, args.systemUser, tdb);
    if (!result.isSuccess) return { isSuccess: false, error: result.error };
    await eraseHardDeletedRowKeys(args, sp, cause);
    await eraseNotesOfDeletedRow({
      registry: args.registry,
      tx: sp,
      entityName: args.entityName,
      rowId: String(args.rowId),
      erasedBy: args.systemUser.id,
    });
    return { isSuccess: true };
  });
}

// A failing search index or KMS rolls the row back; it stays for the next run and must not stop the rest of the tenant.
export async function forgetRowFailingClosed(
  args: ForgetRowArgs,
  onFailed: () => void,
): Promise<{ readonly isSuccess: boolean }> {
  try {
    const result = await forgetRowAndEraseKeys(args);
    if (!result.isSuccess) {
      log.warn(
        `hardDelete tenant=${args.tenantId} entity=${args.entityName} row=${String(args.rowId)} refused, left for the next run`,
      );
      onFailed();
    }
    return result;
  } catch (err) {
    log.warn(
      `hardDelete tenant=${args.tenantId} entity=${args.entityName} row=${String(args.rowId)} failed, left for the next run: ${errorKindOf(err)}`,
    );
    onFailed();
    return { isSuccess: false };
  }
}

// KEK-rotation job for userMfa.totpSecret + recoveryCodes (entity-field
// encryption, same MasterKeyProvider as secrets/config — see
// schema/user-mfa.ts). Modeled directly on config/handlers/reencrypt.job.ts:
// entity-field encryption stores a StoredEnvelope JSON string per value (no
// separate kekVersion column, unlike secrets' DEK-wrap model), so rotation
// means decrypt under the OLD key, then let the executor's own write-path
// re-encrypt under provider.currentVersion() — the same auto-encrypt every
// enable-confirm write already goes through (see enable-confirm.write.ts: it
// passes PLAINTEXT to executor.create, never a manually-built envelope).
//
// Both fields also carry `userOwned` — the executor's own encryptForStorage
// wraps them PII(envelope(plaintext)) (see event-store-executor-context.ts).
// This job reads raw rows via selectMany (bypassing the executor's
// decryptForRead), so it must peel that PII layer itself before the envelope
// cipher ever sees the value, mirroring decryptForRead's PII-then-envelope
// order — an envelope decrypt on a still-PII-wrapped string throws
// "[envelope-cipher] stored value is not valid JSON" instead of rotating anything.
//
// Idempotent: re-running skips rows already on the current kekVersion.
// Every write is a normal executor.update — after a full run even a
// from-scratch projection rebuild only ever sees the current-KEK envelope
// (the very risk this job's plan entry called out: a rebuild resurrecting
// an old-KEK wrap would happen if rotation only touched the read-side
// projection instead of appending a real `.updated` event).

import {
  collectPiiSubjectFields,
  configuredPiiSubjectKms,
  decryptPiiFieldValues,
} from "@cosmicdrift/kumiko-framework/crypto";
import {
  configuredEntityFieldEncryption,
  createEventStoreExecutor,
  type DbConnection,
  selectMany,
} from "@cosmicdrift/kumiko-framework/db";
import type { JobContext, SessionUser, TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { InternalError } from "@cosmicdrift/kumiko-framework/errors";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import type { EnvelopeCipher } from "@cosmicdrift/kumiko-framework/secrets";
import {
  type ChunkedMigrationStopReason,
  classifyStoredEnvelope,
  createTenantDbCache,
  runChunkedMigration,
} from "../../shared/index.ts";
import { userMfaEntity, userMfaTable } from "../schema/user-mfa.ts";

const DEFAULT_BATCH_SIZE = 100;
const DEFAULT_MAX_FAILURES = 10;
const SYSTEM_ROLES = ["system"] as const;

const executor = createEventStoreExecutor(userMfaTable, userMfaEntity, {
  entityName: "user-mfa",
});

const piiFieldNames = collectPiiSubjectFields(userMfaEntity);

export type MfaReencryptJobPayload = {
  readonly batchSize?: number;
  readonly maxDurationMs?: number;
  readonly maxFailures?: number;
};

export type MfaReencryptJobResult = {
  readonly migrated: number;
  readonly failed: number;
  readonly alreadyCurrent: number;
  readonly batchesProcessed: number;
  readonly stoppedReason: ChunkedMigrationStopReason;
};

export async function mfaReencryptJob(
  rawPayload: Record<string, unknown>,
  ctx: JobContext,
  db: DbConnection,
): Promise<void> {
  const payload = rawPayload as MfaReencryptJobPayload; // @cast-boundary engine-payload
  const maybeCipher = configuredEntityFieldEncryption();
  if (!maybeCipher) {
    throw new InternalError({
      message:
        "[auth-mfa:reencrypt] entity-field encryption is not configured — provide a master key " +
        "(KUMIKO_SECRETS_MASTER_KEY_V<n>); run{Prod,Dev}App wire this automatically, custom boots " +
        "call configureEntityFieldEncryption(cipher).",
    });
  }
  // hoisted function declarations below capture this — pin the narrowed
  // type explicitly so TS keeps it inside the closures.
  const cipher: EnvelopeCipher = maybeCipher;
  if (!ctx.services.masterKeyProvider) {
    throw new InternalError({
      message:
        "[auth-mfa:reencrypt] ctx.services.masterKeyProvider missing — wire it via extraContext.masterKeyProvider at boot.",
    });
  }
  const provider = ctx.services.masterKeyProvider;
  // Undefined = per-subject crypto-shredding isn't configured for this app —
  // both fields are then plain envelope strings, no PII layer to peel.
  const piiKms = configuredPiiSubjectKms();

  const batchSize = payload.batchSize ?? DEFAULT_BATCH_SIZE;
  const maxFailures = payload.maxFailures ?? DEFAULT_MAX_FAILURES;
  const deadline = payload.maxDurationMs
    ? Date.now() + payload.maxDurationMs
    : Number.POSITIVE_INFINITY;

  const tdbFor = createTenantDbCache((tenantId) =>
    createTenantDb({
      db,
      tenantId,
      mode: "system",
      reason: "MFA key re-encryption job rewrites enrollments of every tenant",
    }),
  );

  type UserMfaRow = {
    id: string;
    tenantId: string;
    version: number;
    totpSecret: string;
    recoveryCodes: string;
  };

  let alreadyCurrent = 0;
  const targetVersion = provider.currentVersion();

  // Keyset pages by id: the cursor moves past failed rows too, so a page is
  // never served twice and a short page ends the run.
  let cursor: string | undefined;
  let exhausted = false;
  async function nextBatch(): Promise<readonly UserMfaRow[]> {
    if (exhausted) return [];
    const page = await selectMany<UserMfaRow>(
      db,
      userMfaTable,
      cursor === undefined ? {} : { id: { gt: cursor } },
      { orderBy: { col: "id", direction: "asc" }, limit: batchSize },
    );
    if (page.length < batchSize) exhausted = true;
    cursor = page.at(-1)?.id ?? cursor;
    return page;
  }

  async function classifyRow(row: UserMfaRow, tenantId: TenantId) {
    // Peel the PII layer first (if active) so classifyEnvelope/cipher.decrypt
    // below only ever see envelope strings, same order as decryptForRead.
    let envelopeValues: { totpSecret: string; recoveryCodes: string } = row;
    if (piiKms) {
      const unwrapped = await decryptPiiFieldValues(row, piiFieldNames, piiKms, {
        requestId: "auth-mfa-reencrypt-job",
        tenantId,
      });
      envelopeValues = unwrapped as { totpSecret: string; recoveryCodes: string }; // @cast-boundary engine-payload
    }

    // After PII peel (when configured), values must be current-cipher
    // envelopes — non-JSON/non-envelope is not a supported legacy decrypt
    // path, matching config behavior.
    const totpClass = classifyStoredEnvelope(envelopeValues.totpSecret, targetVersion);
    const recoveryClass = classifyStoredEnvelope(envelopeValues.recoveryCodes, targetVersion);
    return { envelopeValues, totpClass, recoveryClass };
  }

  async function rereadRow(rowId: string, tenantId: TenantId) {
    const stored = await tdbFor(tenantId).fetchOne<UserMfaRow>(userMfaTable, { id: rowId });
    if (!stored) return "gone";
    const { totpClass, recoveryClass } = await classifyRow(stored, tenantId);
    return totpClass === "current" && recoveryClass === "current" ? "current" : "stale";
  }

  async function migrateRow(row: UserMfaRow): Promise<"migrated" | "skipped" | "failed"> {
    const tenantId = row.tenantId as TenantId; // @cast-boundary db-row
    const { envelopeValues, totpClass, recoveryClass } = await classifyRow(row, tenantId);
    if (totpClass === "unrecognized" || recoveryClass === "unrecognized") {
      ctx.obs.log?.warn?.(
        `[auth-mfa:reencrypt] row ${row.id} has a field that is not a current-cipher envelope, not re-encryptable`,
      );
      return "failed";
    }
    if (totpClass === "current" && recoveryClass === "current") {
      alreadyCurrent++;
      return "skipped";
    }

    // decrypt failure (unknown kekVersion, tamper) throws → counted as
    // failed via onRowError; the row stays untouched.
    const changes: Record<string, string> = {};
    if (totpClass === "rotate") {
      changes["totpSecret"] = await cipher.decrypt(envelopeValues.totpSecret, { tenantId });
    }
    if (recoveryClass === "rotate") {
      changes["recoveryCodes"] = await cipher.decrypt(envelopeValues.recoveryCodes, { tenantId });
    }

    const actor: SessionUser = { id: "system", tenantId, roles: SYSTEM_ROLES };
    // PLAINTEXT here, not a manually-built envelope — the executor's own
    // write-path (encryptForStorage) re-encrypts under the CURRENT
    // injected cipher/KEK (and re-wraps the PII layer under the same,
    // unrotated subject DEK), exactly like every other write to this field.
    const result = await executor.update(
      { id: row.id, version: row.version, changes },
      actor,
      tdbFor(tenantId),
    );

    if (!result.isSuccess) {
      const stored = await rereadRow(row.id, tenantId);
      if (stored === "current") alreadyCurrent++;
      if (stored !== "stale") return "skipped";
      ctx.obs.log?.warn?.(`[auth-mfa:reencrypt] executor rejected row ${row.id}`, {
        code: result.error.code,
      });
      return "failed";
    }
    return "migrated";
  }

  const outcome = await runChunkedMigration<UserMfaRow>({
    nextBatch,
    migrateRow,
    maxFailures,
    deadlineAt: deadline,
    signal: ctx.lifecycle.signal,
    onRowError: (row, err) => {
      ctx.obs.log?.warn?.(`[auth-mfa:reencrypt] failed to re-encrypt row ${row.id}`, { err });
    },
  });

  const result: MfaReencryptJobResult = {
    migrated: outcome.migrated,
    failed: outcome.failed,
    alreadyCurrent,
    batchesProcessed: outcome.batchesProcessed,
    stoppedReason: outcome.stoppedReason,
  };
  ctx.obs.log?.info?.(`[auth-mfa:reencrypt] complete: ${JSON.stringify(result)}`);
}

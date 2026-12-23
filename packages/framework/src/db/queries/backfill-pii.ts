// One-time backfill for pre-KMS plaintext PII in kumiko_events.
//
// Crypto-shredding only covers NEW writes — events appended
// before a KMS was configured still carry plaintext (user.created email,
// delivery attempt recipientAddress, job payloads). This tool re-encrypts
// them in place, per field, under the owning subject's DEK:
//
//   - entity lifecycle events (<entity>.created/updated/deleted/forgotten/
//     restored) for every entity with PII subject annotations — generic over
//     subject kind (user/tenant/record), since it goes through the
//     same collectPiiEncryptedFields/resolveSubjectForField the live write
//     path uses
//   - custom events from the event-PII catalog (r.defineEvent piiFields) —
//     user/tenant/self subjects, via the same resolveEventSubject the live
//     append path uses
//
// Already-forgotten subjects must NOT get a fresh key minted for their old
// plaintext — three erased-detection layers write [[erased]] instead:
//   1. KeyErasedError from the KMS (subject forgotten in the KMS era)
//   2. the event's own aggregate has a *.forgotten event (pre-KMS forget)
//   3. the resolved user subject's id has a *.forgotten event (custom
//      events referencing a pre-KMS-forgotten user)
//
// Idempotent: ciphertext and sentinel values pass through untouched — a
// second run reports 0 updates. One failing event does not abort the run;
// failures are collected and reported (fail-loud at the caller).
//
// Owner resolution for entity-lifecycle events. The live write path
// (event-store-executor-write.ts) resolves the same chain via
// subject-resolver.ts: row owner, then the owner the same event sets, then
// the field's whenAbsent. Backfill adds two opt-in stages and
// delays whenAbsent behind the projection so a known owner is never shadowed:
//   1. payload — the event section (plus the owner the same event sets) names
//      the owner field; whenAbsent is not applied yet.
//   2. projection ({@link PiiBackfillOptions.resolveOwnerFromProjection}) —
//      pre-owner-field-addition events don't carry it; read it from the
//      entity's current projection row instead.
//      A hard-deleted aggregate falls back to the row stored in its delete event.
//   2b. whenAbsent — the payload again, now falling back to the tenant key (or
//      the row's own record key for whenAbsent: "self") for fields that declare it.
//   3. erase ({@link PiiBackfillOptions.eraseUnresolvableSubjects}) — still
//      unresolvable (hard-deleted aggregate, no projection) → PII_ERASED_SENTINEL.
//   Stages 2 and 3 are opt-in and off by default; without them an
//   unresolvable subject still fails loud into `failures`, as before.
//   4. owner re-key ({@link PiiBackfillOptions.rekeyTenantKeyedOwnerFields}) —
//   tenant-keyed ciphertext of a userOwned field moves under the user the
//   strict chain (stages 1+2, never whenAbsent) names; user-keyed ciphertext
//   moves under the projection's current owner when that is another user (an
//   owner change made before owner transitions re-keyed the value). Only the latest
//   event that carries the field moves: older events were written for the previous
//   owner, and a newer event means the live path already re-keyed the value, so a
//   forget of the previous owner must keep erasing the older ones. An owner
//   cleared again (owner → none) is not recoverable from the projection: such
//   values stay tenant-keyed, unlike the live path that keeps the last owner.
//   For whenAbsent: "self" fields the same stage moves tenant-keyed ciphertext
//   of a still-ownerless row under its record key (written before the field
//   declared "self"); a later owner assignment keeps the created event
//   record-keyed, like the tenant-keyed case.
//
// Snapshots of touched aggregates are dropped per batch (they may cache
// plaintext); the next snapshotting load recreates them. AFTER a run, rebuild the
// affected projections — applyEntityEvent materializes ciphertext AND the
// blind-index columns, which keeps equality lookups (login by email) alive.

import { errorMessageOf } from "@cosmicdrift/kumiko-types/type-guards";
import { configuredEventPiiCatalog } from "../../crypto/event-pii.ts";
import {
  isLocalKeyKmsAdapter,
  type KmsContext,
  type LocalKeyKmsAdapter,
} from "../../crypto/kms-adapter.ts";
import { configuredPiiSubjectKms } from "../../crypto/pii-field-encryption.ts";
import {
  collectPiiEncryptedFields,
  SubjectResolutionError,
} from "../../crypto/subject-resolver.ts";
import type { Registry } from "../../engine/types/index.ts";
import type { DbRunner } from "../connection.ts";
import { asRawClient } from "../query.ts";
import { withoutStatementTimeout } from "../statement-timeout.ts";
import {
  type BackfillBatchScope,
  type EventRow,
  loadProjectionOwners,
  loadUpdatedStreamHistories,
  type PiiEntityTarget,
  streamHistoryKey,
} from "./backfill-pii-lookups.ts";
import { transformEvent } from "./backfill-pii-transform.ts";
import { withEsMaintenance } from "./es-maintenance.ts";
import { blankDeadLetterPayloadsOfAggregates } from "./event-store-payload-scrub.ts";
import { toPostgresArrayLiteral } from "./postgres-array-literal.ts";

export type PiiBackfillFailure = {
  readonly eventId: string;
  readonly reason: string;
};

export type PiiBackfillResult = {
  readonly scannedEvents: number;
  readonly updatedEvents: number;
  readonly encryptedFields: number;
  readonly erasedFields: number;
  // Tenant-keyed personal fields moved under their owner's key (stage 4).
  readonly rekeyedFields: number;
  // Subset of encryptedFields + erasedFields whose owner came from stage 2
  // (the payload itself lacked it).
  readonly ownerFromProjection: number;
  // Subset of erasedFields written because the subject stayed unresolvable
  // through stage 3, not because the subject was already forgotten.
  readonly erasedUnresolvable: number;
  readonly deletedSnapshots: number;
  readonly failures: readonly PiiBackfillFailure[];
};

export type PiiBackfillScanCache = {
  forgottenAggregates?: ReadonlySet<string>;
  destroyedTenants?: ReadonlySet<string>;
};

export type PiiBackfillBatchResult = PiiBackfillResult & {
  // Last scanned event id; null when the batch was empty.
  readonly lastEventId: string | null;
  readonly scannedAll: boolean;
  readonly firstFailedEventId: string | null;
  readonly touchedAggregateTypes: readonly string[];
  readonly touchedEventTypes: readonly string[];
};

export type PiiBackfillOptions = {
  readonly batchSize?: number;
  // Scan + count only, write nothing — including the subject KMS: outcomes
  // are predicted from a read-only kms.getKey probe, never kms.createKey.
  readonly dryRun?: boolean;
  // Stage 2: fall back to the entity's projection row (by aggregate_id)
  // when a lifecycle event's payload doesn't name the owner field.
  readonly resolveOwnerFromProjection?: boolean;
  // Stage 3: write PII_ERASED_SENTINEL for subjects still unresolvable
  // after stage 1+2, instead of failing the event into `failures`.
  readonly eraseUnresolvableSubjects?: boolean;
  // Stage 4: a personal field written while the row had no owner is tenant-keyed
  // forever in the immutable log; once the owner is known, only its own key
  // makes the owner's forget erase the value. Off by default: it decrypts and
  // re-encrypts already-encrypted values.
  readonly rekeyTenantKeyedOwnerFields?: boolean;
};

export type PiiBackfillBatchOptions = PiiBackfillOptions & {
  readonly afterEventId?: bigint | string;
  // Re-scan exactly these events instead of the range after `afterEventId`.
  readonly eventIds?: readonly string[];
  // Caller-held so the forgotten-set full scan is shared across batches.
  readonly scanCache?: PiiBackfillScanCache;
};

function collectPiiTargets(registry: Registry) {
  const entityTargets = new Map<string, PiiEntityTarget>();
  for (const [name, entity] of registry.getAllEntities()) {
    const piiFields = collectPiiEncryptedFields(entity);
    if (piiFields.length > 0) entityTargets.set(name, { entity, piiFields });
  }
  return { entityTargets, eventCatalog: configuredEventPiiCatalog() };
}

function requireLocalKeySubjectKms(caller: string): LocalKeyKmsAdapter {
  const kms = configuredPiiSubjectKms();
  if (!kms) {
    throw new Error(
      `${caller} requires a configured subject KMS — boot with ` +
        "runProdApp({ kms }) / configurePiiSubjectKms(adapter) before running the backfill.",
    );
  }
  if (!isLocalKeyKmsAdapter(kms)) {
    throw new Error(`${caller} requires a local-key KMS adapter`);
  }
  return kms;
}

export function backfillEventPiiEncryption(
  db: DbRunner,
  registry: Registry,
  options: PiiBackfillOptions = {},
): Promise<PiiBackfillResult> {
  return withoutStatementTimeout(db, (unboundedDb) =>
    backfillAllEventBatches(unboundedDb, registry, options),
  );
}

function emptyResult() {
  const failures: PiiBackfillFailure[] = [];
  return {
    scannedEvents: 0,
    updatedEvents: 0,
    encryptedFields: 0,
    erasedFields: 0,
    rekeyedFields: 0,
    ownerFromProjection: 0,
    erasedUnresolvable: 0,
    deletedSnapshots: 0,
    failures,
  };
}

async function backfillAllEventBatches(
  db: DbRunner,
  registry: Registry,
  options: PiiBackfillOptions,
): Promise<PiiBackfillResult> {
  requireLocalKeySubjectKms("backfillEventPiiEncryption");
  const total = emptyResult();
  const scanCache: PiiBackfillScanCache = {};
  let afterEventId: string = "0";

  for (;;) {
    const batch = await backfillEventPiiEncryptionBatch(db, registry, {
      ...options,
      afterEventId,
      scanCache,
    });
    total.scannedEvents += batch.scannedEvents;
    total.updatedEvents += batch.updatedEvents;
    total.encryptedFields += batch.encryptedFields;
    total.erasedFields += batch.erasedFields;
    total.rekeyedFields += batch.rekeyedFields;
    total.ownerFromProjection += batch.ownerFromProjection;
    total.erasedUnresolvable += batch.erasedUnresolvable;
    total.deletedSnapshots += batch.deletedSnapshots;
    total.failures.push(...batch.failures);
    if (batch.lastEventId === null || batch.scannedAll) break;
    afterEventId = batch.lastEventId;
  }
  return total;
}

function failureReason(e: unknown): string {
  const reason = errorMessageOf(e);
  if (!(e instanceof SubjectResolutionError)) return reason;
  return (
    `${reason} (retry with { resolveOwnerFromProjection: true } to resolve the owner ` +
    "from the entity's projection table, and/or { eraseUnresolvableSubjects: true } to " +
    "erase fields whose subject stays unresolvable)"
  );
}

function selectEventBatch(
  { raw, options, entityTargets, eventCatalog }: BackfillBatchScope,
  batchSize: number,
): Promise<readonly EventRow[]> {
  const aggregateTypes = toPostgresArrayLiteral([...entityTargets.keys()]);
  const catalogTypes = toPostgresArrayLiteral([...eventCatalog.keys()]);
  if (options.eventIds) {
    return raw.unsafe<EventRow>(
      `SELECT "id", "aggregate_id", "aggregate_type", "tenant_id", "type", "payload"
           FROM "kumiko_events"
          WHERE ("aggregate_type" = ANY($1::text[]) OR "type" = ANY($2::text[])) AND "id" = ANY($3::bigint[])
          ORDER BY "id" ASC`,
      [aggregateTypes, catalogTypes, toPostgresArrayLiteral([...options.eventIds])],
    );
  }
  return raw.unsafe<EventRow>(
    `SELECT "id", "aggregate_id", "aggregate_type", "tenant_id", "type", "payload"
           FROM "kumiko_events"
          WHERE ("aggregate_type" = ANY($1::text[]) OR "type" = ANY($2::text[])) AND "id" > $3::bigint
          ORDER BY "id" ASC
          LIMIT $4`,
    [aggregateTypes, catalogTypes, String(options.afterEventId ?? 0), batchSize],
  );
}

function emptyBatch(): PiiBackfillBatchResult {
  return {
    ...emptyResult(),
    lastEventId: null,
    scannedAll: true,
    firstFailedEventId: null,
    touchedAggregateTypes: [],
    touchedEventTypes: [],
  };
}

// Processes exactly one batch. Snapshots of the batch's touched aggregates are
// dropped inside the same call so an abort between batches never leaves a
// snapshot that caches plaintext for an already-encrypted stream.
export async function backfillEventPiiEncryptionBatch(
  db: DbRunner,
  registry: Registry,
  options: PiiBackfillBatchOptions = {},
): Promise<PiiBackfillBatchResult> {
  const subjectKms = requireLocalKeySubjectKms("backfillEventPiiEncryptionBatch");
  const batchSize = options.batchSize ?? 500;
  const kmsCtx: KmsContext = { requestId: "pii-backfill" };
  const scope: BackfillBatchScope = {
    db,
    raw: asRawClient(db),
    options,
    subjectKms,
    kmsCtx,
    scanCache: options.scanCache ?? {},
    ...collectPiiTargets(registry),
  };
  if (scope.entityTargets.size === 0 && scope.eventCatalog.size === 0) return emptyBatch();

  const rows = await selectEventBatch(scope, batchSize);
  const last = rows[rows.length - 1];
  if (last === undefined) return emptyBatch();

  const { result, updatedRows, firstFailedEventId } = await encryptRows(scope, rows);
  const touchedAggregates = [...new Set(updatedRows.map((row) => row.aggregate_id))];
  if (!options.dryRun && touchedAggregates.length > 0) {
    result.deletedSnapshots = await dropPlaintextCopies(db, touchedAggregates);
  }

  return {
    ...result,
    lastEventId: String(last.id),
    scannedAll: options.eventIds !== undefined || rows.length < batchSize,
    firstFailedEventId,
    touchedAggregateTypes: [...new Set(updatedRows.map((row) => row.aggregate_type))],
    touchedEventTypes: [...new Set(updatedRows.map((row) => row.type))],
  };
}

async function encryptRows(scope: BackfillBatchScope, rows: readonly EventRow[]) {
  const projectionOwnersByType = await loadProjectionOwners(scope, rows);
  const streamHistories = await loadUpdatedStreamHistories(scope, rows);
  const result = emptyResult();
  const updatedRows: EventRow[] = [];
  let firstFailedEventId: string | null = null;

  for (const row of rows) {
    result.scannedEvents++;
    try {
      const outcome = await transformEvent(
        scope,
        row,
        projectionOwnersByType.get(row.aggregate_type),
        streamHistories.get(streamHistoryKey(row.tenant_id, row.aggregate_id)),
      );
      if (outcome === null) continue;
      result.encryptedFields += outcome.encrypted;
      result.erasedFields += outcome.erased;
      result.rekeyedFields += outcome.rekeyed;
      result.ownerFromProjection += outcome.ownerFromProjection;
      result.erasedUnresolvable += outcome.erasedUnresolvable;
      if (!scope.options.dryRun) {
        // ponytail: one transaction per updated event; batch the writes if a large backfill gets slow
        await withEsMaintenance(scope.db, (tx) =>
          asRawClient(tx).unsafe(
            `UPDATE "kumiko_events" SET "payload" = $1::jsonb WHERE "id" = $2`,
            [outcome.payload, row.id],
          ),
        );
      }
      result.updatedEvents++;
      updatedRows.push(row);
    } catch (e) {
      firstFailedEventId ??= String(row.id);
      result.failures.push({ eventId: String(row.id), reason: failureReason(e) });
    }
  }
  return { result, updatedRows, firstFailedEventId };
}

// Snapshots may cache the plaintext state of touched aggregates, and dead letters hold copies
// of the plaintext payload too. Returns the number of deleted snapshots.
// Part of the batch itself: an abort between two batches must not leave a snapshot that still
// holds plaintext for an already encrypted stream. Dead letters copy the payload too.
async function dropPlaintextCopies(db: DbRunner, aggregateIds: readonly string[]): Promise<number> {
  const deleted = await withEsMaintenance(db, (tx) =>
    asRawClient(tx).unsafe(
      `DELETE FROM "kumiko_snapshots" WHERE "aggregate_id" = ANY($1::uuid[]) RETURNING "aggregate_id"`,
      [toPostgresArrayLiteral([...aggregateIds])],
    ),
  );
  await blankDeadLetterPayloadsOfAggregates(db, [...aggregateIds]);
  return deleted.length;
}

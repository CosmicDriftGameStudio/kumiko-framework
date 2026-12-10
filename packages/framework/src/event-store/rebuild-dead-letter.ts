// Dead-letter storage for apply-handler failures during projection rebuild.
//
// Background: rebuildProjection / rebuildMultiStreamProjection replay the
// event log through apply handlers inside ONE transaction. A single event
// whose (possibly years-old) payload makes its apply throw rolls the whole
// replay back — the projection stays permanently un-rebuildable until the
// event is repaired by hand. The upcaster dead-letter only quarantines
// upcast-TRANSFORM failures, not apply failures.
//
// Quarantine mode (errorPolicy.skipApplyErrors on RebuildDeps, or
// MspErrorMode.rebuild.skipApplyErrors on the MSP definition) confines each
// apply to a savepoint: a throwing apply is rolled back, captured into
// `kumiko_rebuild_dead_letters`, and the replay continues. Replay-after-fix
// is a separate ops step — same stance as the upcaster dead-letter.

import type { ExecutorManagedRunner } from "@cosmicdrift/kumiko-types/executor-brand";
import type { DbConnection, DbRunner } from "../db/connection.ts";
import { bigint, index, jsonb, table as pgTable, text, timestamp, uuid } from "../db/dialect.ts";
import { runInSystemRowLevelSecurityScope } from "../db/row-level-security-scope.ts";
import { withExecutorManagedWrites } from "../db/tenant-db.ts";
import type { Registry, TenantId } from "../engine/types/index.ts";
import { createRebuildCtx } from "../pipeline/rebuild-ctx.ts";
import { ensureDeadLetterTable } from "./ensure-dead-letter-table.ts";
import { loadAggregate, type StoredEvent } from "./event-store.ts";
import { inEventStreamScope } from "./stream-scope.ts";
import { upcastStoredEvent } from "./upcaster.ts";

export const rebuildDeadLetterTable = pgTable(
  "kumiko_rebuild_dead_letters",
  {
    // Surrogate PK — the same event can land here across multiple rebuild
    // attempts before the fix ships, without unique-violation noise.
    id: bigint("id", { mode: "bigint" }).primaryKey().generatedAlwaysAsIdentity(),
    projectionName: text("projection_name").notNull(),
    // StoredEvent.id is surfaced as `string` (bigint serialised for JSON
    // safety) — stored as text to keep the round-trip identity.
    eventId: text("event_id").notNull(),
    tenantId: uuid("tenant_id").notNull(),
    aggregateId: text("aggregate_id").notNull(),
    aggregateType: text("aggregate_type").notNull(),
    eventType: text("event_type").notNull(),
    errorMessage: text("error_message").notNull(),
    payload: jsonb("payload").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    projectionIdx: index("rebuild_dead_letters_projection_idx").on(t.projectionName),
    createdAtIdx: index("rebuild_dead_letters_created_at_idx").on(t.createdAt),
  }),
);

// Idempotent table-create. The rebuild runners call this before the rebuild
// tx whenever quarantine mode is active, so the opt-in works on databases
// provisioned before this table existed.
export async function createRebuildDeadLetterTable(db: DbConnection): Promise<void> {
  await ensureDeadLetterTable(
    db,
    "public.kumiko_rebuild_dead_letters",
    "kumikoRebuildDeadLetters",
    rebuildDeadLetterTable,
  );
}

export type SkippedApply = {
  readonly event: StoredEvent;
  readonly error: unknown;
};

// One INSERT binds 8 parameters per row; Postgres caps a statement at 65,535 bind parameters.
const DEAD_LETTER_INSERT_CHUNK_SIZE = 1000;

// Bulk-write, called ONCE at the end of a quarantining rebuild (inside its
// tx). Unqualified insert — during the rebuild the search_path points at the
// shadow schema, and this table exists only in public, so it falls through.
export async function recordRebuildDeadLetters(
  db: DbRunner,
  projectionName: string,
  skipped: readonly SkippedApply[],
): Promise<void> {
  const { insertMany } = await import("../db/query.ts");
  for (let offset = 0; offset < skipped.length; offset += DEAD_LETTER_INSERT_CHUNK_SIZE) {
    await insertMany(
      db,
      rebuildDeadLetterTable,
      skipped.slice(offset, offset + DEAD_LETTER_INSERT_CHUNK_SIZE).map(({ event, error }) => ({
        projectionName,
        eventId: event.id,
        tenantId: event.tenantId,
        aggregateId: event.aggregateId,
        aggregateType: event.aggregateType,
        eventType: event.type,
        errorMessage: error instanceof Error ? error.message : String(error),
        payload: event.payload,
      })),
    );
  }
}

export type RebuildDeadLetterRow = {
  readonly id: bigint;
  readonly projectionName: string;
  readonly eventId: string;
  readonly tenantId: string;
  readonly aggregateId: string;
  readonly aggregateType: string;
  readonly eventType: string;
  readonly errorMessage: string;
  readonly payload: Record<string, unknown>;
  readonly createdAt: Date;
};

export type ReplayDeadLetterResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly error: string };

// Targeted replay of ONE quarantined event after the apply was fixed: the event is re-read from
// the log (not from the payload copy, which a scrub may have dropped), upcast, and applied to the
// live projection table inside one transaction together with the removal of its dead-letter row.
// A failing apply rolls the transaction back, so the entry stays and the error is returned.
// A single old event applied after newer events of the same aggregate would overwrite the newer
// state (updated/deleted), so that case is refused unless `force` is set.
export async function replayRebuildDeadLetter(
  db: DbConnection,
  registry: Registry,
  deadLetterId: bigint,
  options: { readonly force?: boolean } = {},
): Promise<ReplayDeadLetterResult> {
  const { selectMany, deleteMany } = await import("../db/query.ts");
  const [letter] = await selectMany<RebuildDeadLetterRow>(db, rebuildDeadLetterTable, {
    id: deadLetterId,
  });
  if (letter === undefined) return { ok: false, error: `dead letter ${deadLetterId} not found` };

  const tenantId = letter.tenantId as TenantId; // @cast-boundary db-row
  try {
    await runInSystemRowLevelSecurityScope(
      "dead-letter replay applies one event of any tenant",
      () =>
        inEventStreamScope(tenantId, () =>
          db.begin(async (tx: DbRunner) => {
            const stream = await loadAggregate(tx, letter.aggregateId, tenantId, {
              includeArchived: true,
            });
            const stored = stream.find((event) => event.id === letter.eventId);
            if (stored === undefined) {
              throw new Error(`event ${letter.eventId} no longer exists in the event log`);
            }
            if (options.force !== true) {
              assertNoNewerSubscribedEvents(registry, letter.projectionName, stream, stored);
            }
            const event = await upcastStoredEvent(stored, registry.getEventUpcasters(), {
              db: tx,
              tenantId,
            });
            await applyToProjection(
              registry,
              letter.projectionName,
              event,
              withExecutorManagedWrites(tx),
              tenantId,
            );
            await deleteMany(tx, rebuildDeadLetterTable, { id: deadLetterId });
          }),
        ),
    );
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

function assertNoNewerSubscribedEvents(
  registry: Registry,
  projectionName: string,
  stream: readonly StoredEvent[],
  stored: StoredEvent,
): void {
  const applyMap =
    registry.getAllProjections().get(projectionName)?.apply ??
    registry.getAllMultiStreamProjections().get(projectionName)?.apply ??
    {};
  const newer = stream.filter((e) => e.version > stored.version && e.type in applyMap);
  if (newer.length === 0) return;
  throw new Error(
    `aggregate ${stored.aggregateId} has ${newer.length} later event(s) that "${projectionName}" applies; replaying the old event alone would overwrite the newer state. Full rebuild needed: kumiko project rebuild ${projectionName} (or replay with --force to accept that)`,
  );
}

async function applyToProjection(
  registry: Registry,
  projectionName: string,
  event: StoredEvent,
  tx: ExecutorManagedRunner,
  tenantId: TenantId,
): Promise<void> {
  const projection = registry.getAllProjections().get(projectionName);
  if (projection) {
    const applyFn = projection.apply[event.type];
    if (!applyFn)
      throw new Error(`projection "${projectionName}" has no apply for "${event.type}"`);
    await applyFn(event, tx, projection.table);
    return;
  }
  const msp = registry.getAllMultiStreamProjections().get(projectionName);
  const applyFn = msp?.apply[event.type];
  if (!applyFn) {
    throw new Error(`no projection "${projectionName}" with an apply for "${event.type}"`);
  }
  await applyFn(event, tx, createRebuildCtx(registry, tx, tenantId));
}

// Ops-side triage query, optionally scoped to one projection.
export async function listRebuildDeadLetters(
  db: DbConnection,
  options: { projectionName?: string; limit?: number } = {},
): Promise<readonly RebuildDeadLetterRow[]> {
  const { selectMany } = await import("../db/query.ts");
  const limit = options.limit ?? 100;
  const where =
    options.projectionName !== undefined ? { projectionName: options.projectionName } : undefined;
  return selectMany<RebuildDeadLetterRow>(db, rebuildDeadLetterTable, where, {
    orderBy: { col: "createdAt", direction: "desc" },
    limit,
  });
}

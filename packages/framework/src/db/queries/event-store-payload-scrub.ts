import type { DbRunner } from "../connection.ts";
import { asRawClient } from "../query.ts";
import { tableExists } from "../schema-inspection.ts";
import { toPostgresArrayLiteral } from "./postgres-array-literal.ts";

export type ScrubEventRow = {
  readonly id: bigint | string;
  readonly aggregate_id: string;
  readonly aggregate_type: string;
  readonly tenant_id: string;
  readonly type: string;
  readonly payload: Record<string, unknown>;
};

export function selectEventsOfTypeAfter(
  db: DbRunner,
  eventType: string,
  afterEventId: string,
  limit: number,
): Promise<readonly ScrubEventRow[]> {
  return asRawClient(db).unsafe<ScrubEventRow>(
    `SELECT "id", "aggregate_id", "aggregate_type", "tenant_id", "type", "payload"
       FROM "kumiko_events"
      WHERE "type" = $1 AND "id" > $2::bigint
      ORDER BY "id" ASC
      LIMIT $3`,
    [eventType, afterEventId, limit],
  );
}

export async function replaceEventPayload(
  db: DbRunner,
  eventId: bigint | string,
  payload: Record<string, unknown>,
): Promise<void> {
  await asRawClient(db).unsafe(`UPDATE "kumiko_events" SET "payload" = $1::jsonb WHERE "id" = $2`, [
    payload,
    eventId,
  ]);
}

// Snapshots may cache the replaced values of the streams; the next snapshotting load recreates them.
export async function deleteSnapshotsOfAggregates(
  db: DbRunner,
  aggregateIds: readonly string[],
): Promise<number> {
  const deleted = await asRawClient(db).unsafe(
    `DELETE FROM "kumiko_snapshots" WHERE "aggregate_id" = ANY($1::uuid[]) RETURNING "aggregate_id"`,
    [toPostgresArrayLiteral([...aggregateIds])],
  );
  await deleteDeadLetterCopiesOfAggregates(db, aggregateIds);
  return deleted.length;
}

// Dead letters copy the event payload (rebuild.payload, upcaster.original_payload). After a
// scrub or PII backfill they would keep the old plaintext, so they are dropped with the snapshots;
// the event itself stays in kumiko_events and a replay re-reads it from there. Both tables are
// created lazily.
export async function deleteDeadLetterCopiesOfAggregates(
  db: DbRunner,
  aggregateIds: readonly string[],
): Promise<number> {
  let deleted = 0;
  for (const tableName of DEAD_LETTER_TABLE_NAMES) {
    if (!(await tableExists(db, tableName))) continue;
    const rows = await asRawClient(db).unsafe(
      `DELETE FROM "${tableName}" WHERE "aggregate_id" = ANY($1::text[]) RETURNING "id"`,
      [toPostgresArrayLiteral([...aggregateIds])],
    );
    deleted += rows.length;
  }
  return deleted;
}

const DEAD_LETTER_TABLE_NAMES = ["kumiko_rebuild_dead_letters", "kumiko_upcaster_dead_letters"];

// Returns the number of events whose header carried the key; with dryRun nothing is written.
export async function removeEventHeaderKey(
  db: DbRunner,
  args: { readonly eventTypes: readonly string[]; readonly key: string; readonly dryRun: boolean },
): Promise<number> {
  const types = toPostgresArrayLiteral([...args.eventTypes]);
  const rows = args.dryRun
    ? await asRawClient(db).unsafe(
        `SELECT "id" FROM "kumiko_events"
          WHERE "type" = ANY($1::text[]) AND "metadata"->'headers' ? $2`,
        [types, args.key],
      )
    : await asRawClient(db).unsafe(
        `UPDATE "kumiko_events" SET "metadata" = "metadata" #- ARRAY['headers', $2]::text[]
          WHERE "type" = ANY($1::text[]) AND "metadata"->'headers' ? $2
          RETURNING "id"`,
        [types, args.key],
      );
  return rows.length;
}

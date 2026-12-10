import type { DbRunner } from "../connection.ts";
import { asRawClient } from "../query.ts";
import { tableExists } from "../schema-inspection.ts";
import { withEsMaintenance } from "./es-maintenance.ts";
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
  await withEsMaintenance(db, (tx) =>
    asRawClient(tx).unsafe(`UPDATE "kumiko_events" SET "payload" = $1::jsonb WHERE "id" = $2`, [
      payload,
      eventId,
    ]),
  );
}

// Snapshots may cache the replaced values of the streams; the next snapshotting load recreates them.
export async function deleteSnapshotsOfAggregates(
  db: DbRunner,
  aggregateIds: readonly string[],
): Promise<number> {
  const deleted = await withEsMaintenance(db, (tx) =>
    asRawClient(tx).unsafe(
      `DELETE FROM "kumiko_snapshots" WHERE "aggregate_id" = ANY($1::uuid[]) RETURNING "aggregate_id"`,
      [toPostgresArrayLiteral([...aggregateIds])],
    ),
  );
  await blankDeadLetterPayloadsOfAggregates(db, aggregateIds);
  return deleted.length;
}

// Dead letters copy the event payload (rebuild.payload, upcaster.original_payload). After a
// scrub or PII backfill they would keep the old plaintext, so the copy is blanked while the row
// (event id, error, projection) stays as the quarantine record; a replay re-reads the event from
// kumiko_events. Both tables are created lazily.
export async function blankDeadLetterPayloadsOfAggregates(
  db: DbRunner,
  aggregateIds: readonly string[],
): Promise<number> {
  let blanked = 0;
  for (const { tableName, payloadColumn } of DEAD_LETTER_PAYLOAD_COLUMNS) {
    if (!(await tableExists(db, tableName))) continue;
    const rows = await asRawClient(db).unsafe(
      `UPDATE "${tableName}" SET "${payloadColumn}" = '{}'::jsonb WHERE "aggregate_id" = ANY($1::text[]) RETURNING "id"`,
      [toPostgresArrayLiteral([...aggregateIds])],
    );
    blanked += rows.length;
  }
  return blanked;
}

const DEAD_LETTER_PAYLOAD_COLUMNS = [
  { tableName: "kumiko_rebuild_dead_letters", payloadColumn: "payload" },
  { tableName: "kumiko_upcaster_dead_letters", payloadColumn: "original_payload" },
];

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
    : await withEsMaintenance(db, (tx) =>
        asRawClient(tx).unsafe(
          `UPDATE "kumiko_events" SET "metadata" = "metadata" #- ARRAY['headers', $2]::text[]
          WHERE "type" = ANY($1::text[]) AND "metadata"->'headers' ? $2
          RETURNING "id"`,
          [types, args.key],
        ),
      );
  return rows.length;
}

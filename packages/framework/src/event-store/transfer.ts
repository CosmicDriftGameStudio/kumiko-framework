// The event store's own tenant-transfer primitive: the ONE place allowed to
// move a stream across the tenant boundary (enforced by
// the es-literal-writes plugin allowlist). Each move leaves an audit event in
// the destination tenant.
//
// Runs entirely on the caller-supplied DbRunner, so the move rides whatever
// transaction the caller is already inside (tenant-handover's claim handler
// commits it together with the root row's ownership write — see
// move-entity-graph.ts's file header for why that matters).

import { AGGREGATE_TRANSFERRED_EVENT_TYPE } from "../crypto/system-event-pii.ts";
import type { DbRunner } from "../db/index.ts";
import { selectAggregateIdsWithOtherTypes } from "../db/queries/event-store.ts";
import {
  deleteSnapshotsForAggregates,
  transferArchivedStreamRows,
  transferEventRows,
} from "../db/queries/event-store-transfer.ts";
import type { TenantId } from "../engine/types/index.ts";
import { InternalError } from "../errors/index.ts";
import { generateId } from "../utils/ids.ts";
import { append } from "./event-store.ts";

export const AGGREGATE_TRANSFER_STREAM_TYPE = "aggregate-transfer";
export { AGGREGATE_TRANSFERRED_EVENT_TYPE };

export type TransferAggregateStreamsArgs = {
  readonly sourceTenantId: TenantId;
  readonly destinationTenantId: TenantId;
  readonly aggregateType: string;
  readonly aggregateIds: readonly string[];
  readonly transferredBy: string;
};

// Moves one aggregate type's event history, drops its cached snapshots, and
// carries any archive marker across the tenant boundary. Returns the number
// of aggregates that actually had events (and therefore moved) — an id in
// `aggregateIds` with no events under `sourceTenantId`/`aggregateType`
// contributes nothing and gets no follow-up event.
export async function transferAggregateStreams(
  db: DbRunner,
  args: TransferAggregateStreamsArgs,
): Promise<number> {
  if (args.aggregateIds.length === 0) return 0;

  // Streams of different aggregate types on one id share one version sequence; moving only one
  // type would leave version gaps in the destination and a headless remainder in the source.
  const mixedIds = await selectAggregateIdsWithOtherTypes(
    db,
    args.sourceTenantId,
    args.aggregateIds,
    args.aggregateType,
  );
  if (mixedIds.length > 0) {
    throw new InternalError({
      message: `transferAggregateStreams: aggregate ${mixedIds.join(", ")} carries events of another aggregate type than "${args.aggregateType}" and shares its version sequence with them. Moving one type would split the stream; resolve the foreign-type events first.`,
    });
  }

  const movedAggregateIds = await transferEventRows(db, {
    sourceTenantId: args.sourceTenantId,
    destinationTenantId: args.destinationTenantId,
    aggregateType: args.aggregateType,
    aggregateIds: args.aggregateIds,
  });
  if (movedAggregateIds.length === 0) return 0;

  await deleteSnapshotsForAggregates(db, {
    tenantId: args.sourceTenantId,
    aggregateIds: movedAggregateIds,
  });
  await transferArchivedStreamRows(db, {
    sourceTenantId: args.sourceTenantId,
    destinationTenantId: args.destinationTenantId,
    aggregateType: args.aggregateType,
    aggregateIds: movedAggregateIds,
  });

  for (const aggregateId of movedAggregateIds) {
    // A fresh, own stream — not an append onto the moved aggregate's own
    // stream — so the marker never bumps the moved aggregate's version or
    // shows up when a projection replays that aggregate's history.
    await append(db, {
      aggregateId: generateId(),
      aggregateType: AGGREGATE_TRANSFER_STREAM_TYPE,
      tenantId: args.destinationTenantId,
      expectedVersion: 0,
      type: AGGREGATE_TRANSFERRED_EVENT_TYPE,
      payload: {
        aggregateType: args.aggregateType,
        aggregateId,
        sourceTenantId: args.sourceTenantId,
        destinationTenantId: args.destinationTenantId,
      },
      metadata: { userId: args.transferredBy },
    });
  }

  return movedAggregateIds.length;
}

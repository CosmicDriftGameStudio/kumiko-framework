import { updateMany } from "@cosmicdrift/kumiko-framework/db";
import { access, defineWriteHandler, type HandlerDb } from "@cosmicdrift/kumiko-framework/engine";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import * as z from "zod";
import { HEARTBEAT_MIN_INTERVAL_MINUTES, SYNC_STATE } from "../constants.ts";
import { deviceTable } from "../schema/device.ts";

export const uploadOutcomeSchema = z.enum(["accepted", "quotaRejected"]);

export const syncReportSchema = z.object({
  state: z.enum([SYNC_STATE.idle, SYNC_STATE.syncing, SYNC_STATE.error]),
  queued: z.number().int().min(0),
  failed: z.number().int().min(0),
  lastSyncAt: z.iso.datetime().optional(),
});

async function stampQuotaOutcome(
  db: HandlerDb,
  deviceId: string,
  upload: z.infer<typeof uploadOutcomeSchema> | undefined,
  decidedAt: Temporal.Instant,
): Promise<void> {
  if (upload === "quotaRejected") {
    // Both stamps only move forward and a refusal must be newer than the last acceptance, so a
    // late touch cannot revive a refusal an acceptance already superseded. `where` has no OR:
    // the (unset | older) x (unset | older) combinations are tried in turn.
    const rejectedBefore = [{ quotaRejectedAt: null }, { quotaRejectedAt: { lt: decidedAt } }];
    const acceptedBefore = [{ quotaAcceptedAt: null }, { quotaAcceptedAt: { lt: decidedAt } }];
    for (const rejected of rejectedBefore) {
      for (const accepted of acceptedBefore) {
        const stamped = await updateMany(
          db,
          deviceTable,
          { quotaRejectedAt: decidedAt },
          { id: deviceId, ...rejected, ...accepted },
        );
        if (stamped.length > 0) return;
      }
    }
  } else if (upload === "accepted") {
    const stamped = await updateMany(
      db,
      deviceTable,
      { quotaAcceptedAt: decidedAt },
      { id: deviceId, quotaAcceptedAt: null },
    );
    if (stamped.length === 0) {
      await updateMany(
        db,
        deviceTable,
        { quotaAcceptedAt: decidedAt },
        { id: deviceId, quotaAcceptedAt: { lt: decidedAt } },
      );
    }
    await updateMany(
      db,
      deviceTable,
      { quotaRejectedAt: null },
      { id: deviceId, quotaRejectedAt: { lt: decidedAt } },
    );
  }
}

// Throttled: a device that uploads in bursts must not rewrite its row per file. `where` has no OR,
// so each way to qualify is its own conditional update: never seen, seen long ago, or a reported
// version that differs from the stored one (an upgrade must show up at once, not after the throttle).
export const touchDeviceWrite = defineWriteHandler({
  name: "touch-device",
  schema: z.object({
    deviceId: z.uuid(),
    reportedVersion: z.string().min(1).max(64).optional(),
    sync: syncReportSchema.optional(),
    // Only the heartbeat hands the retry signal to the satellite; an upload must not swallow it.
    consumeRetry: z.boolean().optional(),
    upload: uploadOutcomeSchema.optional(),
    // When the route learned the upload outcome; touches of parallel uploads arrive in any order.
    uploadDecidedAt: z.iso.datetime().optional(),
  }),
  access: { roles: access.system },
  agent: { expose: false },
  description:
    "Internal: records that a device was seen (and the software version it reported), at most once per few minutes.",
  handler: async (event, ctx) => {
    const now = ctx.tz.now();
    const { sync } = event.payload;
    const set = {
      lastSeenAt: now,
      ...(event.payload.reportedVersion !== undefined && {
        reportedVersion: event.payload.reportedVersion,
      }),
      ...(sync !== undefined && {
        syncState: sync.state,
        syncQueued: sync.queued,
        syncFailed: sync.failed,
        ...(sync.lastSyncAt !== undefined && {
          syncLastAt: Temporal.Instant.from(sync.lastSyncAt),
        }),
      }),
    };
    const { deviceId } = event.payload;
    const { reportedVersion } = event.payload;
    const qualifying = [
      { lastSeenAt: null },
      { lastSeenAt: { lt: now.subtract({ minutes: HEARTBEAT_MIN_INTERVAL_MINUTES }) } },
      ...(reportedVersion === undefined
        ? []
        : [{ reportedVersion: null }, { reportedVersion: { ne: reportedVersion } }]),
      // A change of state or failure count is shown at once, like a new version.
      ...(sync === undefined
        ? []
        : [
            { syncState: null },
            { syncState: { ne: sync.state } },
            { syncFailed: null },
            { syncFailed: { ne: sync.failed } },
          ]),
    ];
    for (const condition of qualifying) {
      const updated = await updateMany(ctx.db, deviceTable, set, { id: deviceId, ...condition });
      if (updated.length > 0) break;
    }
    // Conditional both ways: a paused satellite retrying or a normal upload adds no write. An
    // acceptance only clears a refusal decided before it, so a late touch of an earlier accepted
    // upload cannot undo the refusal of a later one.
    const decidedAt =
      event.payload.uploadDecidedAt === undefined
        ? now
        : Temporal.Instant.from(event.payload.uploadDecidedAt);
    await stampQuotaOutcome(ctx.db, deviceId, event.payload.upload, decidedAt);
    // One conditional update: of two parallel heartbeats only one clears the flag and gets `retry`.
    const retry =
      event.payload.consumeRetry === true &&
      (
        await updateMany(
          ctx.db,
          deviceTable,
          { retryRequestedAt: null },
          { id: deviceId, retryRequestedAt: { ne: null } },
        )
      ).length > 0;
    return { isSuccess: true as const, data: { ok: true, retry } };
  },
});

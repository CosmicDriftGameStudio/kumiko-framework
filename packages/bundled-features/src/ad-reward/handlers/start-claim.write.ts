import { defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import * as z from "zod";
import { evaluateAllowance, historyWindowStartMs } from "../allowance.ts";
import {
  adRewardFailure,
  emitGranted,
  type GrantedEventDef,
  unknownPlacementFailure,
} from "../claim-grant.ts";
import {
  CLAIM_HISTORY_LIMIT,
  CLAIM_LOCK_NAMESPACE,
  ClaimSources,
  ClaimStatuses,
  PLACEMENT_NAME_MAX_LENGTH,
} from "../constants.ts";
import { adRewardClaimExecutor } from "../entity.ts";
import type { ResolvedAdRewardOptions } from "../options.ts";

const startClaimSchema = z.object({
  placement: z.string().min(1).max(PLACEMENT_NAME_MAX_LENGTH),
});

export function createStartClaimWrite(options: ResolvedAdRewardOptions, granted: GrantedEventDef) {
  return defineWriteHandler({
    name: "start-claim",
    schema: startClaimSchema,
    access: {
      openToAll: {
        reason:
          "any signed-in player may claim a rewarded ad for himself; limit and cooldown per placement are enforced under a lock, the claim belongs to the caller",
      },
    },
    description:
      "Starts a rewarded-ad claim for one placement of the calling user, refused when the placement's limit or cooldown is used up. Returns the claimId and the customData string to pass to the ad as custom_data; the claim becomes confirmed when AdMob's signed callback arrives, or at once when the app's skipsVideo hook says no video is needed.",
    agent: { expose: false },
    handler: async (event, ctx) => {
      const { placement } = event.payload;
      const userId = event.user.id;
      const placementOptions = options.placements[placement];
      if (placementOptions === undefined) return unknownPlacementFailure(placement);

      // Limit and cooldown count over several claims: without the lock two parallel claims both pass.
      await ctx.db.advisoryXactLock(CLAIM_LOCK_NAMESPACE, `${userId}:${placement}`);

      const nowMs = ctx.tz.now().epochMilliseconds;
      // Filtered in the database: expired open claims pile up and would push confirmed ones out of a
      // newest-first page, which would let the limit be dodged. Open claims hold their slot only
      // within the time to live, so that bound is part of their filter.
      const windowStartMs = historyWindowStartMs(placementOptions, nowMs);
      const holdingSince = (status: string, sinceMs: number) =>
        adRewardClaimExecutor.list(
          {
            filters: [
              { field: "userId", op: "eq", value: userId },
              { field: "placement", op: "eq", value: placement },
              { field: "status", op: "eq", value: status },
              {
                field: "startedAt",
                op: "gte",
                value: Temporal.Instant.fromEpochMilliseconds(sinceMs),
              },
            ],
            limit: CLAIM_HISTORY_LIMIT,
          },
          event.user,
          ctx.db,
        );
      const [confirmed, open] = await Promise.all([
        holdingSince(ClaimStatuses.confirmed, windowStartMs),
        holdingSince(ClaimStatuses.open, Math.max(windowStartMs, nowMs - options.claimTtlMs + 1)),
      ]);
      const allowance = evaluateAllowance(
        placementOptions,
        [...confirmed.rows, ...open.rows].map((claim) => claim.startedAt.epochMilliseconds),
        nowMs,
      );
      if (!allowance.allowed) {
        return adRewardFailure(allowance.reason, { retryAfterMs: allowance.retryAfterMs });
      }

      const skipsVideo = (await options.skipsVideo?.(ctx, userId, placement)) === true;
      const startedAt = ctx.tz.now();
      const created = await adRewardClaimExecutor.create(
        skipsVideo
          ? {
              userId,
              placement,
              status: ClaimStatuses.confirmed,
              source: ClaimSources.skippedVideo,
              startedAt,
              resolvedAt: startedAt,
            }
          : { userId, placement, status: ClaimStatuses.open, startedAt },
        event.user,
        ctx.db,
      );
      if (!created.isSuccess) return created;

      const claimId = String(created.data.id);
      if (skipsVideo) {
        await emitGranted(
          ctx,
          granted,
          { claimId, userId, placement, source: ClaimSources.skippedVideo },
          created.data.event.version,
        );
      }
      return {
        isSuccess: true as const,
        data: {
          claimId,
          status: skipsVideo ? ClaimStatuses.confirmed : ClaimStatuses.open,
          customData: `${event.user.tenantId}:${claimId}`,
        },
      };
    },
  });
}

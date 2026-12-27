import { defineWriteHandler, type WriteResult } from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import { CLAIM_LOCK_NAMESPACE, ClaimStatuses, RejectionReasons } from "../constants.ts";
import { adRewardClaimExecutor, findOwnClaim } from "../entity.ts";

const RELEASE_CLAIM_RATE_LIMIT = { per: "user+handler", limit: 30, windowSeconds: 60 } as const;

export function createReleaseClaimWrite() {
  return defineWriteHandler({
    name: "release-claim",
    schema: z.object({ claimId: z.uuid() }),
    access: {
      openToAll: {
        reason:
          "a signed-in player gives up his own open claim; it can only take a reward away from himself",
      },
    },
    description:
      "Rejects the calling user's own open claim, so that it no longer holds its limit slot; the app calls it when its server finally refused an unverified video. A claim that is not open or not the caller's stays as it is.",
    rateLimit: RELEASE_CLAIM_RATE_LIMIT,
    agent: { expose: false },
    handler: async (event, ctx): Promise<WriteResult<{ readonly released: boolean }>> => {
      const { claimId } = event.payload;
      const found = await findOwnClaim(claimId, event.user, ctx.db);
      if (found !== null) {
        // same order as start-claim, which must not see the claim vanish while it resumes it
        await ctx.db.advisoryXactLock(CLAIM_LOCK_NAMESPACE, `${event.user.id}:${found.placement}`);
        await ctx.db.advisoryXactLock(CLAIM_LOCK_NAMESPACE, claimId);
      }
      const claim = await findOwnClaim(claimId, event.user, ctx.db);
      if (claim === null || claim.userId !== event.user.id || claim.status !== ClaimStatuses.open) {
        return { isSuccess: true, data: { released: false } };
      }
      const rejected = await adRewardClaimExecutor.update(
        {
          id: claim.id,
          version: claim.version,
          changes: {
            status: ClaimStatuses.rejected,
            rejectionReason: RejectionReasons.released,
            resolvedAt: ctx.tz.now(),
          },
        },
        event.user,
        ctx.db,
      );
      if (!rejected.isSuccess) return rejected;
      return { isSuccess: true, data: { released: true } };
    },
  });
}

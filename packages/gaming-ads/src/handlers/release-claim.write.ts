import { defineWriteHandler, type WriteResult } from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import { CLAIM_LOCK_NAMESPACE, RejectionReasons } from "../constants.ts";
import { findOwnClaim, rejectOpenClaim } from "../entity.ts";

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
      }
      const rejected = await rejectOpenClaim({
        id: claimId,
        user: event.user,
        db: ctx.db,
        reason: RejectionReasons.released,
        resolvedAt: ctx.tz.now(),
      });
      if (rejected === undefined) return { isSuccess: true, data: { released: false } };
      if (!rejected.isSuccess) return rejected;
      return { isSuccess: true, data: { released: true } };
    },
  });
}

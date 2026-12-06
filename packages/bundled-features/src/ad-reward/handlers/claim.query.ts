import { defineQueryHandler } from "@cosmicdrift/kumiko-framework/engine";
import { isOneOf } from "@cosmicdrift/kumiko-types/type-guards";
import * as z from "zod";
import {
  CLAIM_SOURCE_VALUES,
  CLAIM_STATUS_VALUES,
  type ClaimSource,
  type ClaimStatus,
  ClaimStatuses,
  RejectionReasons,
} from "../constants.ts";
import { adRewardClaimExecutor } from "../entity.ts";
import type { ResolvedAdRewardOptions } from "../options.ts";

export type ClaimView = {
  readonly claimId: string;
  readonly placement: string;
  readonly status: ClaimStatus;
  readonly source: ClaimSource | null;
  readonly rejectionReason: string | null;
};

export type ClaimQueryResult = { readonly claim: ClaimView | null };

export function createClaimQuery(options: ResolvedAdRewardOptions) {
  return defineQueryHandler({
    name: "claim",
    schema: z.object({ claimId: z.uuid() }),
    access: {
      openToAll: {
        reason:
          "a signed-in player reads his own claim; a claim of another user answers like an unknown one",
      },
    },
    description:
      "Returns the calling user's rewarded-ad claim by id with its status (open, confirmed or rejected), or null when the claim does not exist or belongs to someone else; poll it after showing the video. An open claim past its time to live reads as rejected with reason expired.",
    agent: { expose: false },
    handler: async (query, ctx): Promise<ClaimQueryResult> => {
      const claim = await adRewardClaimExecutor.detail(
        { id: query.payload.claimId },
        query.user,
        ctx.db,
      );
      if (claim === null || claim.userId !== query.user.id) return { claim: null };

      // Statuses are only written by this feature; anything else is a corrupt row.
      if (!isOneOf(CLAIM_STATUS_VALUES, claim.status)) return { claim: null };
      const storedStatus = claim.status;
      const isExpired =
        claim.status === ClaimStatuses.open &&
        claim.startedAt.epochMilliseconds + options.claimTtlMs <= ctx.tz.now().epochMilliseconds;
      return {
        claim: {
          claimId: String(claim.id),
          placement: claim.placement,
          status: isExpired ? ClaimStatuses.rejected : storedStatus,
          source: isOneOf(CLAIM_SOURCE_VALUES, claim.source) ? claim.source : null,
          rejectionReason: isExpired ? RejectionReasons.expired : (claim.rejectionReason ?? null),
        },
      };
    },
  });
}

import {
  defineWriteHandler,
  SYSTEM_ROLE,
  type WriteResult,
} from "@cosmicdrift/kumiko-framework/engine";
import { isUniqueConstraintFailure } from "@cosmicdrift/kumiko-framework/errors";
import * as z from "zod";
import { emitGranted, type GrantedEventDef } from "../claim-grant.ts";
import {
  CLAIM_LOCK_NAMESPACE,
  ClaimSources,
  ClaimStatuses,
  RejectionReasons,
  TRANSACTION_UNIQUE_CONSTRAINT,
} from "../constants.ts";
import { adRewardClaimExecutor, findOwnClaim } from "../entity.ts";
import type { ResolvedAdRewardOptions } from "../options.ts";

export const ConfirmOutcomes = {
  confirmed: "confirmed",
  duplicate: "duplicate",
  unknownClaim: "unknown-claim",
  alreadyResolved: "already-resolved",
  expired: "expired",
  wrongAdUnit: "wrong-ad-unit",
  transactionReused: "transaction-reused",
} as const;

export type ConfirmOutcome = (typeof ConfirmOutcomes)[keyof typeof ConfirmOutcomes];
type ConfirmData = { readonly outcome: ConfirmOutcome; readonly placement?: string };

function done(outcome: ConfirmOutcome, placement?: string) {
  const data: ConfirmData = { outcome, ...(placement !== undefined && { placement }) };
  return { isSuccess: true as const, data };
}

const confirmClaimSchema = z.object({
  claimId: z.uuid(),
  userId: z.string().min(1),
  transactionId: z.string().min(1),
  adUnit: z.string().min(1),
});

export function createConfirmClaimWrite(
  options: ResolvedAdRewardOptions,
  granted: GrantedEventDef,
) {
  return defineWriteHandler({
    name: "confirm-claim",
    dispatchOnly: true,
    schema: confirmClaimSchema,
    // Called by the SSV callback route after Google's signature was verified, as the system user.
    access: { roles: [SYSTEM_ROLE] },
    agent: { expose: false },
    description:
      "Confirms the open claim of a user once AdMob's signed callback for it was verified, and emits ad-reward:event:granted. A repeated callback, a claim that is not open, a foreign user, an unknown claim and an ad unit of another placement confirm nothing; an open claim past its time to live is rejected.",
    handler: async (event, ctx): Promise<WriteResult<ConfirmData>> => {
      const { claimId, userId, transactionId, adUnit } = event.payload;
      // Two callbacks for one claim (Google retries) must not both see it open.
      await ctx.db.advisoryXactLock(CLAIM_LOCK_NAMESPACE, claimId);

      const claim = await findOwnClaim(claimId, event.user, ctx.db);
      if (claim === null || claim.userId !== userId) {
        return done(ConfirmOutcomes.unknownClaim);
      }
      if (claim.status !== ClaimStatuses.open) {
        if (claim.transactionId === transactionId) return done(ConfirmOutcomes.duplicate);
        const hasExpired = claim.rejectionReason === RejectionReasons.expired;
        return done(
          hasExpired ? ConfirmOutcomes.expired : ConfirmOutcomes.alreadyResolved,
          claim.placement,
        );
      }
      const placement = options.placements.get(claim.placement);
      if (!placement?.adUnitSuffixes.has(adUnit)) {
        return done(ConfirmOutcomes.wrongAdUnit, claim.placement);
      }

      const now = ctx.tz.now();
      if (claim.startedAt.epochMilliseconds + options.claimTtlMs <= now.epochMilliseconds) {
        const rejected = await adRewardClaimExecutor.update(
          {
            id: claim.id,
            version: claim.version,
            changes: {
              status: ClaimStatuses.rejected,
              rejectionReason: RejectionReasons.expired,
              resolvedAt: now,
            },
          },
          event.user,
          ctx.db,
        );
        if (!rejected.isSuccess) return rejected;
        return done(ConfirmOutcomes.expired, claim.placement);
      }

      const confirmed = await adRewardClaimExecutor.update(
        {
          id: claim.id,
          version: claim.version,
          changes: {
            status: ClaimStatuses.confirmed,
            source: ClaimSources.ssv,
            resolvedAt: now,
            transactionId,
          },
        },
        event.user,
        ctx.db,
      );
      if (!confirmed.isSuccess) {
        // The same signed callback replayed for another claim of this tenant.
        if (isUniqueConstraintFailure(confirmed, TRANSACTION_UNIQUE_CONSTRAINT)) {
          return done(ConfirmOutcomes.transactionReused, claim.placement);
        }
        return confirmed;
      }
      const hookFailure = await emitGranted(
        ctx,
        granted,
        placement.reward,
        {
          claimId,
          userId,
          placement: claim.placement,
          source: ClaimSources.ssv,
          subject: claim.subject,
        },
        confirmed.data.event.version,
      );
      if (hookFailure !== undefined) return hookFailure;
      return done(ConfirmOutcomes.confirmed);
    },
  });
}

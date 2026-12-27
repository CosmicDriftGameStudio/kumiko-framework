import {
  type EventDef,
  emitEvent,
  type HandlerContext,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  ConflictError,
  UnprocessableError,
  type WriteFailure,
  writeFailure,
} from "@cosmicdrift/kumiko-framework/errors";
import * as z from "zod";
import {
  type AdRewardFailureReason,
  AdRewardFailureReasons,
  CLAIM_AGGREGATE_TYPE,
  type ClaimSource,
} from "./constants.ts";
import type { GrantedHook } from "./options.ts";
import { runReward } from "./reward-writes.ts";

export const grantedEventSchema = z.object({
  placement: z.string().min(1),
  userId: z.string().min(1),
  claimId: z.string().min(1),
  source: z.string().min(1),
  subject: z.string().min(1).optional(),
});
export type GrantedEventPayload = z.infer<typeof grantedEventSchema>;
export type GrantedEventDef = EventDef<GrantedEventPayload>;

export function adRewardFailure(
  reason: AdRewardFailureReason,
  details: Record<string, unknown> = {},
) {
  return writeFailure(new ConflictError({ message: reason, details: { ...details, reason } }));
}

export function unknownPlacementFailure(placement: string) {
  return writeFailure(
    new UnprocessableError("unknown_placement", {
      message: `ad-reward: placement "${placement}" is not declared`,
    }),
  );
}

export function subjectRequiredFailure(placement: string) {
  return writeFailure(
    new UnprocessableError(AdRewardFailureReasons.subjectRequired, {
      message: `ad-reward: placement "${placement}" limits per subject and needs a subject`,
    }),
  );
}

export function unknownSubjectFailure(placement: string, subject: string) {
  return writeFailure(
    new UnprocessableError(AdRewardFailureReasons.unknownSubject, {
      message: `ad-reward: placement "${placement}" does not accept subject "${subject}"`,
    }),
  );
}

/**
 * Appends the granted event onto the claim's own stream, right after the write that created
 * `expectedVersion`, then runs the placement's reward. The caller must return a failure, so that it rolls back.
 */
export async function emitGranted(
  ctx: HandlerContext,
  granted: GrantedEventDef,
  reward: GrantedHook,
  claim: {
    readonly claimId: string;
    readonly userId: string;
    readonly placement: string;
    readonly source: ClaimSource;
    readonly subject?: string | null;
  },
  expectedVersion: number,
): Promise<WriteFailure | undefined> {
  const payload: GrantedEventPayload = {
    placement: claim.placement,
    userId: claim.userId,
    claimId: claim.claimId,
    source: claim.source,
    ...(claim.subject ? { subject: claim.subject } : {}),
  };
  await emitEvent(ctx, granted, {
    aggregateId: claim.claimId,
    aggregateType: CLAIM_AGGREGATE_TYPE,
    payload,
    expectedVersion,
  });
  return runReward(ctx, reward, payload);
}

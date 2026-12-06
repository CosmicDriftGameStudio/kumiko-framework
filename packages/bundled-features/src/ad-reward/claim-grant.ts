import {
  type EventDef,
  emitEvent,
  type HandlerContext,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  ConflictError,
  UnprocessableError,
  writeFailure,
} from "@cosmicdrift/kumiko-framework/errors";
import * as z from "zod";
import { type AdRewardFailureReason, CLAIM_AGGREGATE_TYPE, type ClaimSource } from "./constants.ts";

export const grantedEventSchema = z.object({
  placement: z.string().min(1),
  userId: z.string().min(1),
  claimId: z.string().min(1),
  source: z.string().min(1),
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

/** Appends the granted event onto the claim's own stream, right after the write that created `expectedVersion`. */
export async function emitGranted(
  ctx: HandlerContext,
  granted: GrantedEventDef,
  claim: {
    readonly claimId: string;
    readonly userId: string;
    readonly placement: string;
    readonly source: ClaimSource;
  },
  expectedVersion: number,
): Promise<void> {
  await emitEvent(ctx, granted, {
    aggregateId: claim.claimId,
    aggregateType: CLAIM_AGGREGATE_TYPE,
    payload: {
      placement: claim.placement,
      userId: claim.userId,
      claimId: claim.claimId,
      source: claim.source,
    },
    expectedVersion,
  });
}

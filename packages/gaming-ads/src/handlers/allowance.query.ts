import { defineQueryHandler } from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import {
  evaluateAllowance,
  historyWindowStartMs,
  liveOpenClaimsSinceMs,
  usedSlots,
} from "../allowance.ts";
import {
  type ClaimStatus,
  ClaimStatuses,
  PLACEMENT_NAME_MAX_LENGTH,
  SUBJECT_MAX_LENGTH,
  SUBJECT_PATTERN,
} from "../constants.ts";
import { type AllowanceQueryResult, LimitPeriods, type PlacementAllowance } from "../contract.ts";
import { claimStartsMs, listOwnClaims } from "../entity.ts";
import type { ResolvedAdRewardOptions } from "../options.ts";

const allowanceSchema = z.object({
  subjects: z
    .record(
      z.string().max(PLACEMENT_NAME_MAX_LENGTH),
      z.string().min(1).max(SUBJECT_MAX_LENGTH).regex(SUBJECT_PATTERN),
    )
    .optional(),
});

export function createAllowanceQuery(options: ResolvedAdRewardOptions) {
  return defineQueryHandler({
    name: "allowance",
    schema: allowanceSchema,
    access: {
      openToAll: { reason: "a signed-in player reads how many rewarded videos he has left" },
    },
    description:
      "Returns per placement how many rewarded videos the calling user can still get (left, and retryAfterMs while a cooldown runs or the period is used up). Open claims do not reduce left, start-claim hands them out again; `confirmed` and `open` give both counts. A placement limited per subject is listed only when `subjects` names a subject for it. While the app's isOpen hook is false, isOpen is false and nothing is left.",
    agent: { expose: false },
    handler: async (query, ctx): Promise<AllowanceQueryResult> => {
      const userId = query.user.id;
      const isOpen = (await options.isOpen?.(ctx)) !== false;
      const nowMs = ctx.tz.now().epochMilliseconds;
      const placements: Record<string, PlacementAllowance> = {};
      for (const [name, placement] of options.placements) {
        const limitsPerSubject = placement.limit.per === LimitPeriods.subject;
        const subject = limitsPerSubject ? query.payload.subjects?.[name] : undefined;
        if (limitsPerSubject && subject === undefined) continue;
        const claimsOf = (status: ClaimStatus, sinceMs: number, onlySubject?: string) =>
          listOwnClaims({
            db: ctx.db,
            user: query.user,
            userId,
            placement: name,
            status,
            sinceMs,
            subject: onlySubject,
          });
        const windowStartMs = historyWindowStartMs(placement, nowMs);
        const liveSinceMs = liveOpenClaimsSinceMs(nowMs, options.claimTtlMs);
        const starts = claimStartsMs(await claimsOf(ClaimStatuses.confirmed, windowStartMs));
        const subjectStarts = limitsPerSubject
          ? claimStartsMs(await claimsOf(ClaimStatuses.confirmed, 0, subject))
          : [];
        const openStarts = claimStartsMs(await claimsOf(ClaimStatuses.open, liveSinceMs, subject));
        const confirmed = usedSlots(placement, starts, nowMs, subjectStarts);
        const counts = {
          confirmed,
          open: usedSlots(placement, openStarts, nowMs, openStarts),
        };
        if (
          !isOpen ||
          (subject !== undefined && !(await placement.acceptsSubject?.(ctx, userId, subject)))
        ) {
          placements[name] = { left: 0, ...counts };
          continue;
        }
        const allowance = evaluateAllowance(placement, starts, nowMs, subjectStarts);
        placements[name] = {
          left: Math.max(placement.limit.max - confirmed, 0),
          ...counts,
          ...(!allowance.allowed &&
            allowance.retryAfterMs !== undefined && { retryAfterMs: allowance.retryAfterMs }),
        };
      }
      return { isOpen, placements };
    },
  });
}

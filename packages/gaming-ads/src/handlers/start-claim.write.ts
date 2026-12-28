import {
  defineWriteHandler,
  type HandlerContext,
  type SessionUser,
} from "@cosmicdrift/kumiko-framework/engine";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import * as z from "zod";
import { evaluateAllowance, historyWindowStartMs, liveOpenClaimsSinceMs } from "../allowance.ts";
import {
  adRewardFailure,
  emitGranted,
  type GrantedEventDef,
  subjectRequiredFailure,
  unknownPlacementFailure,
  unknownSubjectFailure,
} from "../claim-grant.ts";
import {
  AdRewardFailureReasons,
  CLAIM_HISTORY_LIMIT,
  CLAIM_LOCK_NAMESPACE,
  ClaimSources,
  type ClaimStatus,
  ClaimStatuses,
  PLACEMENT_NAME_MAX_LENGTH,
  RejectionReasons,
  SUBJECT_MAX_LENGTH,
  SUBJECT_PATTERN,
} from "../constants.ts";
import { LimitPeriods, type StartedClaim } from "../contract.ts";
import {
  adRewardClaimExecutor,
  claimStartsMs,
  findOwnClaim,
  listOwnClaims,
  ownTenant,
  rejectOpenClaim,
} from "../entity.ts";
import type { GrantedHook, ResolvedAdRewardOptions } from "../options.ts";

// A start is a database write, so the cap stops a client from spinning claims in a loop.
const START_CLAIM_RATE_LIMIT = { per: "user+handler", limit: 30, windowSeconds: 60 } as const;

const startClaimSchema = z.object({
  placement: z.string().min(1).max(PLACEMENT_NAME_MAX_LENGTH),
  subject: z.string().min(1).max(SUBJECT_MAX_LENGTH).regex(SUBJECT_PATTERN).optional(),
});

/** Rejects the user's open claims on a placement that outlived the time to live; returns the first failed update. */
async function rejectExpiredOpenClaims(input: {
  readonly ctx: HandlerContext;
  readonly user: SessionUser;
  readonly userId: string;
  readonly placement: string;
  readonly nowMs: number;
  readonly claimTtlMs: number;
}) {
  const { ctx, user, userId, placement, nowMs, claimTtlMs } = input;
  const expiredOpen = await adRewardClaimExecutor.list(
    {
      filters: [
        ownTenant(ctx.db),
        { field: "userId", op: "eq", value: userId },
        { field: "placement", op: "eq", value: placement },
        { field: "status", op: "eq", value: ClaimStatuses.open },
        {
          field: "startedAt",
          op: "lt",
          value: Temporal.Instant.fromEpochMilliseconds(nowMs - claimTtlMs + 1),
        },
      ],
      limit: CLAIM_HISTORY_LIMIT,
    },
    user,
    ctx.db,
  );
  for (const { id } of expiredOpen.rows) {
    const rejected = await rejectOpenClaim({
      id,
      user,
      db: ctx.db,
      reason: RejectionReasons.expired,
      resolvedAt: ctx.tz.now(),
    });
    if (rejected !== undefined && !rejected.isSuccess) return rejected;
  }
  return { isSuccess: true as const };
}

async function createOpenOrSkippedClaim(input: {
  readonly ctx: HandlerContext;
  readonly user: SessionUser;
  readonly granted: GrantedEventDef;
  readonly reward: GrantedHook;
  readonly userId: string;
  readonly placement: string;
  readonly subject: string | undefined;
  readonly isSkipped: boolean;
  readonly claimTtlMs: number;
}) {
  const { ctx, user, granted, reward, userId, placement, subject, isSkipped, claimTtlMs } = input;
  const subjectField = subject === undefined ? {} : { subject };
  const startedAt = ctx.tz.now();
  const created = await adRewardClaimExecutor.create(
    isSkipped
      ? {
          userId,
          placement,
          ...subjectField,
          status: ClaimStatuses.confirmed,
          source: ClaimSources.skippedVideo,
          startedAt,
          resolvedAt: startedAt,
        }
      : {
          userId,
          placement,
          ...subjectField,
          status: ClaimStatuses.open,
          startedAt,
        },
    user,
    ctx.db,
  );
  if (!created.isSuccess) return created;

  const claimId = String(created.data.id);
  if (isSkipped) {
    const hookFailure = await emitGranted(
      ctx,
      granted,
      reward,
      { claimId, userId, placement, source: ClaimSources.skippedVideo, subject },
      created.data.event.version,
    );
    if (hookFailure !== undefined) return hookFailure;
  }
  return startedClaim(user, claimId, isSkipped, claimTtlMs);
}

function startedClaim(
  user: SessionUser,
  claimId: string,
  isConfirmed: boolean,
  expiresInMs: number,
) {
  const data: StartedClaim = {
    claimId,
    status: isConfirmed ? ClaimStatuses.confirmed : ClaimStatuses.open,
    customData: `${user.tenantId}:${claimId}`,
    expiresInMs,
  };
  return { isSuccess: true as const, data };
}

/** The player started paying while a claim was open: confirm that one instead of a second slot. */
async function confirmSkipped(input: {
  readonly ctx: HandlerContext;
  readonly user: SessionUser;
  readonly granted: GrantedEventDef;
  readonly reward: GrantedHook;
  readonly claimId: string;
  readonly claimTtlMs: number;
}) {
  const { ctx, user, granted, reward, claimId, claimTtlMs } = input;
  await ctx.db.advisoryXactLock(CLAIM_LOCK_NAMESPACE, claimId);
  const claim = await findOwnClaim(claimId, user, ctx.db);
  // a callback got there first: the claim is confirmed already
  if (claim === null || claim.status !== ClaimStatuses.open) {
    return startedClaim(user, claimId, true, claimTtlMs);
  }
  const updated = await adRewardClaimExecutor.update(
    {
      id: claim.id,
      version: claim.version,
      changes: {
        status: ClaimStatuses.confirmed,
        source: ClaimSources.skippedVideo,
        resolvedAt: ctx.tz.now(),
      },
    },
    user,
    ctx.db,
  );
  if (!updated.isSuccess) return updated;
  const hookFailure = await emitGranted(
    ctx,
    granted,
    reward,
    {
      claimId,
      userId: claim.userId,
      placement: claim.placement,
      source: ClaimSources.skippedVideo,
      subject: claim.subject,
    },
    updated.data.event.version,
  );
  if (hookFailure !== undefined) return hookFailure;
  return startedClaim(user, claimId, true, claimTtlMs);
}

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
      "Starts a rewarded-ad claim for one placement of the calling user, optionally for a subject (the target the reward is for, such as a season or event id; required when the placement limits per subject, where the limit counts claims per user, placement and subject without a time window), and returns the still open claim of this placement and subject instead of a second one (one that is about to expire is released and replaced); a new claim is refused when the placement's limit or cooldown is used up, and every start while the app's isOpen hook says no new claims may start. Returns the claimId, expiresInMs and the customData string to pass to the ad as custom_data; the claim becomes confirmed when AdMob's signed callback arrives, or at once when the app's skipsVideo hook says no video is needed. Open claims of this placement past their time to live are rejected here as expired when the start succeeds.",
    rateLimit: START_CLAIM_RATE_LIMIT,
    agent: { expose: false },
    handler: async (event, ctx) => {
      const { placement, subject } = event.payload;
      const userId = event.user.id;
      const placementOptions = options.placements.get(placement);
      if (placementOptions === undefined) return unknownPlacementFailure(placement);
      if ((await options.isOpen?.(ctx)) === false) {
        return adRewardFailure(AdRewardFailureReasons.closed, {});
      }
      const limitsPerSubject = placementOptions.limit.per === LimitPeriods.subject;
      if (limitsPerSubject && subject === undefined) return subjectRequiredFailure(placement);
      if (
        subject !== undefined &&
        !(await placementOptions.acceptsSubject?.(ctx, userId, subject))
      ) {
        return unknownSubjectFailure(placement, subject);
      }

      // One lock per placement, not per subject: the cooldown counts over all subjects of the placement.
      await ctx.db.advisoryXactLock(CLAIM_LOCK_NAMESPACE, `${userId}:${placement}`);

      const nowMs = ctx.tz.now().epochMilliseconds;
      const swept = await rejectExpiredOpenClaims({
        ctx,
        user: event.user,
        userId,
        placement,
        nowMs,
        claimTtlMs: options.claimTtlMs,
      });
      if (!swept.isSuccess) return swept;

      // Filtered in the database: expired open claims pile up and would push confirmed ones out of a
      // newest-first page, which would let the limit be dodged. Open claims hold their slot only
      // within the time to live, so that bound is part of their filter.
      const claimsOf = (status: ClaimStatus, sinceMs: number, onlySubject?: string) =>
        listOwnClaims({
          db: ctx.db,
          user: event.user,
          userId,
          placement,
          status,
          sinceMs,
          subject: onlySubject,
        });
      const open = await claimsOf(
        ClaimStatuses.open,
        liveOpenClaimsSinceMs(nowMs, options.claimTtlMs),
      );
      const skipsVideo = async () =>
        (await options.skipsVideo?.(ctx, userId, placement, subject)) === true;
      const resumable = open.rows.find((claim) => (claim.subject ?? undefined) === subject);
      if (resumable !== undefined) {
        const claimId = String(resumable.id);
        const expiresInMs = resumable.startedAt.epochMilliseconds + options.claimTtlMs - nowMs;
        if (await skipsVideo()) {
          return confirmSkipped({
            ctx,
            user: event.user,
            granted,
            reward: placementOptions.reward,
            claimId,
            claimTtlMs: options.claimTtlMs,
          });
        }
        if (expiresInMs > options.claimRenewMs) {
          return startedClaim(event.user, claimId, false, expiresInMs);
        }
        const released = await rejectOpenClaim({
          id: resumable.id,
          user: event.user,
          db: ctx.db,
          reason: RejectionReasons.released,
          resolvedAt: ctx.tz.now(),
        });
        if (released !== undefined && !released.isSuccess) return released;
      }

      const windowStartMs = historyWindowStartMs(placementOptions, nowMs);
      const [confirmed, confirmedForSubject] = await Promise.all([
        claimsOf(ClaimStatuses.confirmed, windowStartMs),
        limitsPerSubject ? claimsOf(ClaimStatuses.confirmed, 0, subject) : { rows: [] },
      ]);
      const allowance = evaluateAllowance(
        placementOptions,
        [
          ...claimStartsMs(confirmed),
          // the claim released above holds neither a slot nor the cooldown
          ...claimStartsMs({ rows: open.rows.filter((claim) => claim !== resumable) }).filter(
            (startedAt) => startedAt >= windowStartMs,
          ),
        ],
        nowMs,
        claimStartsMs(confirmedForSubject),
      );
      if (!allowance.allowed) {
        const { reason, retryAfterMs } = allowance;
        return adRewardFailure(reason, retryAfterMs === undefined ? {} : { retryAfterMs });
      }

      return createOpenOrSkippedClaim({
        ctx,
        user: event.user,
        granted,
        reward: placementOptions.reward,
        userId,
        placement,
        subject,
        // a claim is only replaced when its video is not skipped
        isSkipped: resumable === undefined && (await skipsVideo()),
        claimTtlMs: options.claimTtlMs,
      });
    },
  });
}

import { defineWriteHandler, type HandlerContext } from "@cosmicdrift/kumiko-framework/engine";
import { UnprocessableError, writeFailure } from "@cosmicdrift/kumiko-framework/errors";
import * as z from "zod";
import { USER_STATUS, userTable } from "../../user/index.ts";
import { redeemDeletionToken } from "../deletion-token.ts";
import {
  type DeletionRequestedMailOptions,
  resolveDeletionGracePeriod,
  type StartGracePeriodResult,
  sendDeletionRequestedNotification,
  startDeletionGracePeriod,
} from "./deletion-grace-period.ts";

export type ConfirmDeletionByTokenOptions = DeletionRequestedMailOptions;

// Use the same generic 422 for every token-error path (malformed / bad_signature /
// expired / missing secret) so callers cannot determine whether a token belongs to a user.
function invalidToken(): UnprocessableError {
  return new UnprocessableError("invalid_or_expired_token");
}

// userId comes from the not-yet-verified token (attacker-controlled input). A failed
// lookup—for example, a type-mismatched id on an int/uuid column—must not surface as a
// 500; null is treated by the caller as "no pending request" (generic 422). HMAC
// verification remains the actual gate.
async function readPendingDeletionRequestId(
  ctx: HandlerContext,
  userId: string,
): Promise<string | null> {
  try {
    const row = await ctx.db
      .global(userTable)
      .fetchOne<{ pendingDeletionRequestId: string | null }>({
        id: userId,
      });
    return row?.["pendingDeletionRequestId"] ?? null;
  } catch {
    return null;
  }
}

// Anonymous apex flow step 2: verify-link target. Verifies the HMAC token,
// extracts the userId, and flips the grace period through the shared logic —
// in ONE atomic step with the anchor spend: commitDeletion carries
// the actual grace-period transition, so a crash after the spend can no
// longer lose the write step.
//
// Replay protection: the row's requestId is part of the verify key.
// We read it via the (unverified, lookup-only) userId from the token, reject
// a missing entry, and verify the token against the CURRENT requestId. After
// a cancel-deletion (status → Active, pendingDeletionRequestId → null), a
// replayed token fails against the nulled/renewed requestId — no re-arm.
//
// Concurrency: two simultaneous confirms of the same token both read
// the same requestId and both verify the HMAC — commitDeletion spends the
// anchor AND writes the transition atomically (expect: status===Active &&
// pendingDeletionRequestId===requestId), so exactly one wins. The loser gets
// the same generic 422 as an invalid token — no status leak.
export function createConfirmDeletionByTokenHandler(opts: ConfirmDeletionByTokenOptions = {}) {
  return defineWriteHandler({
    name: "confirm-deletion-by-token",
    schema: z.object({ token: z.string().min(1) }),
    access: {
      roles: ["anonymous"],
      anySignedIn: true,
    },
    escapeHatch: {
      grants: ["systemIdentity", "unsafeRaw"],
      reason:
        "resolveDeletionGracePeriod reads the tenant compliance profiles via ctx.dispatch.queryAs(SYSTEM, " +
        "...) to compute the grace period end — the anonymous token holder has no read access " +
        "to that tenant-config projection. startDeletionGracePeriod also appends the user " +
        "lifecycle event on the SYSTEM_TENANT_ID user stream.",
    },
    agent: { expose: false },
    rateLimit: { per: "ip+handler", limit: 10, windowSeconds: 60 },
    tenantlessAnonymous: true,
    handler: async (event, ctx) => {
      let started: Extract<StartGracePeriodResult, { ok: true }> | undefined;

      // The row's requestId is part of the verify key, so a token from a
      // cancelled or superseded cycle fails. Every error path ends in the same
      // generic 422 — commitDeletion folding the grace-period write into the
      // anchor-spend means there's no separate res.ok branch left to leak a
      // concrete status through.
      const verified = await redeemDeletionToken({
        token: event.payload.token,
        secret: opts.deletionTokenSecret,
        loadPendingRequestId: (userId) => readPendingDeletionRequestId(ctx, userId),
        commitDeletion: async (userId, requestId) => {
          const runner = ctx.db.unsafeRawAllTenants();
          const res = await startDeletionGracePeriod(
            ctx,
            userId,
            () => resolveDeletionGracePeriod(ctx, userId, event.user.tenantId, runner),
            runner,
            { pendingDeletionRequestId: requestId },
          );
          if (!res.ok) return false;
          started = res;
          return true;
        },
      });
      if (!verified.ok || started === undefined) return writeFailure(invalidToken());

      // The anonymous flow never sent the deletion-requested mail, so a user
      // who confirmed by link had no cancel path at all.
      await sendDeletionRequestedNotification(
        ctx,
        opts,
        {
          userId: verified.subject,
          userEmail: started.userEmail,
          userLocale: started.userLocale,
          userTimeZone: started.userTimeZone,
          tenantId: event.user.tenantId,
          gracePeriodEnd: started.gracePeriodEnd,
        },
        "confirm-deletion-by-token",
      );

      return {
        isSuccess: true as const,
        data: {
          status: USER_STATUS.DeletionRequested,
          gracePeriodEnd: started.gracePeriodEnd.toString(),
        },
      };
    },
  });
}

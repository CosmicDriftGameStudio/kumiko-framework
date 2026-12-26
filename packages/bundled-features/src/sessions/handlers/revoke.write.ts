import { fetchOne, selectMany, updateMany } from "@cosmicdrift/kumiko-framework/db";
import { defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import { generateId, mapWithConcurrency } from "@cosmicdrift/kumiko-framework/utils";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import * as z from "zod";
import { KMS_POOL_CONCURRENCY, unprocessable } from "../../shared/index.ts";
import { SessionErrors, USER_SESSION_ENTITY_NAME, USER_SESSION_SOURCE } from "../constants.ts";
import { deviceKeyOf } from "../device-key.ts";
import { userSessionTable } from "../schema/user-session.ts";
import {
  SESSION_REVOKED_AGGREGATE_TYPE,
  SESSION_REVOKED_EVENT_QN,
} from "../session-revoked-event.ts";

// Revoke a single session by id (= JWT jti). Three distinguishable outcomes:
//
//   - Success: row existed, belonged to the caller, was live → revokedAt
//     stamped to now().
//   - already_revoked: row existed, belonged to the caller, was ALREADY
//     revoked → distinct error so UIs can show "logged out at <time>"
//     instead of a generic access-denied. Audit's original revokedAt is
//     preserved (isNull-guard on the UPDATE).
//   - ownership_denied: row didn't exist OR belonged to another user. Same
//     response for both branches = no existence oracle for other users' sids.
//
// Try the UPDATE first with the full constraint set (id + userId + live);
// if it touches zero rows, a second SELECT disambiguates the reason. The
// second roundtrip only happens on the error path — success stays single-
// roundtrip.
export const revokeWrite = defineWriteHandler({
  name: "user-session:revoke",
  schema: z.object({
    id: z.uuid(),
    /** Ends only this sign-in. For callers that name every session themselves, such as a list that
     *  tells devices apart by more than browser and address. */
    onlyThisSession: z.boolean().optional(),
  }),
  access: {
    openToAll: {
      reason:
        "each signed-in user revokes only their own session by id; the update is " +
        "scoped to the caller's own userId",
    },
  },
  description:
    "Irreversibly signs one of the caller's own devices out by the id of one of its sessions, ending every live sign-in with the same browser and address except the current one (onlyThisSession limits it to the given id); use it when a user wants to drop a single device, and note that revoking their current session logs them out.",
  agent: { risk: "high" },
  handler: async (event, ctx) => {
    const updated = await updateMany<{ userAgent: string | null; ip: string | null }>(
      ctx.db,
      userSessionTable,
      { revokedAt: Temporal.Now.instant() },
      { id: event.payload.id, userId: event.user.id, revokedAt: null },
    );

    const [target] = updated;
    if (target) {
      // The device list shows equal sign-ins as one row, so signing the row out ends all of them.
      const sessionIds = [event.payload.id];
      const key =
        event.payload.onlyThisSession === true
          ? null
          : await deviceKeyOf(target, "sessions:revoke");
      if (key !== null) {
        const live = await selectMany<{ id: string; userAgent: string | null; ip: string | null }>(
          ctx.db,
          userSessionTable,
          { userId: event.user.id, revokedAt: null, expiresAt: { gt: Temporal.Now.instant() } },
        );
        const keys = await mapWithConcurrency(live, KMS_POOL_CONCURRENCY, (row) =>
          deviceKeyOf(row, "sessions:revoke"),
        );
        for (const [index, row] of live.entries()) {
          if (keys[index] !== key || row.id === event.user.sid) continue;
          await updateMany(
            ctx.db,
            userSessionTable,
            { revokedAt: Temporal.Now.instant() },
            { id: row.id, userId: event.user.id, revokedAt: null },
          );
          sessionIds.push(row.id);
        }
      }

      // Lightweight append alongside the direct-write above — NOT a
      // lifecycle event for store_user_sessions (that table stays an
      // unmanaged direct-write store, see feature.ts). Own aggregate id per
      // revoke, no predecessor to satisfy, no version_conflict against a
      // concurrent revoke on a different sid.
      await ctx.events.unsafeAppend({
        aggregateId: generateId(),
        aggregateType: SESSION_REVOKED_AGGREGATE_TYPE,
        type: SESSION_REVOKED_EVENT_QN,
        payload: { userId: event.user.id, sessionIds },
        expectedVersion: 0,
      });
      await ctx.services.liveSources?.changed(USER_SESSION_SOURCE);
      return { isSuccess: true, data: { id: event.payload.id } };
    }

    // Zero rows touched — disambiguate between "not yours" and "already
    // revoked" via a point-read. Only hits on the error path.
    const row = await fetchOne<{ userId: string; revokedAt: unknown }>(ctx.db, userSessionTable, {
      id: event.payload.id,
    });

    if (row && row.userId === event.user.id && row.revokedAt !== null) {
      return unprocessable(SessionErrors.alreadyRevoked, "sessions.errors.alreadyRevoked", {
        id: event.payload.id,
      });
    }

    return unprocessable(SessionErrors.ownershipDenied, "errors.ownershipDenied", {
      scope: "entity",
      entityName: USER_SESSION_ENTITY_NAME,
      action: "revoke",
      userId: event.user.id,
    });
  },
});

import { fetchOne, updateMany } from "@cosmicdrift/kumiko-framework/db";
import { defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import { UnprocessableError, writeFailure } from "@cosmicdrift/kumiko-framework/errors";
import { generateId } from "@cosmicdrift/kumiko-framework/utils";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import * as z from "zod";
import { SessionErrors, USER_SESSION_ENTITY_NAME, USER_SESSION_SOURCE } from "../constants.ts";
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
  }),
  access: {
    openToAll: {
      reason:
        "each signed-in user revokes only their own session by id; the update is " +
        "scoped to the caller's own userId",
    },
  },
  description:
    "Irreversibly signs one of the caller's own sessions out by id; use it when a user wants to drop a single device, and note that revoking their current session logs them out.",
  agent: { risk: "high" },
  handler: async (event, ctx) => {
    const updated = await updateMany(
      ctx.db,
      userSessionTable,
      { revokedAt: Temporal.Now.instant() },
      { id: event.payload.id, userId: event.user.id, revokedAt: null },
    );

    if (updated.length > 0) {
      // Lightweight append alongside the direct-write above — NOT a
      // lifecycle event for store_user_sessions (that table stays an
      // unmanaged direct-write store, see feature.ts). Own aggregate id per
      // revoke, no predecessor to satisfy, no version_conflict against a
      // concurrent revoke on a different sid.
      await ctx.events.unsafeAppend({
        aggregateId: generateId(),
        aggregateType: SESSION_REVOKED_AGGREGATE_TYPE,
        type: SESSION_REVOKED_EVENT_QN,
        payload: { userId: event.user.id, sessionIds: [event.payload.id] },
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
      return writeFailure(
        new UnprocessableError(SessionErrors.alreadyRevoked, {
          i18nKey: "sessions.errors.alreadyRevoked",
          details: { id: event.payload.id },
        }),
      );
    }

    return writeFailure(
      new UnprocessableError(SessionErrors.ownershipDenied, {
        i18nKey: "errors.ownershipDenied",
        details: {
          scope: "entity",
          entityName: USER_SESSION_ENTITY_NAME,
          action: "revoke",
          userId: event.user.id,
        },
      }),
    );
  },
});

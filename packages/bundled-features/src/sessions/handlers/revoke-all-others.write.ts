import { updateMany } from "@cosmicdrift/kumiko-framework/db";
import { defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import { UnprocessableError, writeFailure } from "@cosmicdrift/kumiko-framework/errors";
import { generateId } from "@cosmicdrift/kumiko-framework/utils";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import * as z from "zod";
import { SessionErrors, USER_SESSION_SOURCE } from "../constants.ts";
import { userSessionTable } from "../schema/user-session.ts";
import {
  SESSION_REVOKED_AGGREGATE_TYPE,
  SESSION_REVOKED_EVENT_QN,
} from "../session-revoked-event.ts";

// "Sign out everywhere else" — keep the caller's current session, kill all
// other live sessions for this user. Requires `user.sid` so "keep current"
// is well-defined; without it we refuse loudly rather than silently nuking
// the caller's own session along with the others.
export const revokeAllOthersWrite = defineWriteHandler({
  name: "user-session:revoke-all-others",
  schema: z.object({}),
  access: {
    openToAll: {
      reason:
        "each signed-in user revokes only their own other sessions; the update is " +
        "scoped to the caller's own userId, keeping only their current session (sid)",
    },
  },
  description:
    'Irreversibly signs the calling user out of every session except the one making the request and reports how many were dropped; use it for a "sign out everywhere else" action after a suspected compromise.',
  agent: { risk: "high" },
  handler: async (event, ctx) => {
    const keepSid = event.user.sid;
    if (!keepSid) {
      return writeFailure(
        new UnprocessableError(SessionErrors.sessionRequired, {
          i18nKey: "sessions.errors.sessionRequired",
          details: { userId: event.user.id },
        }),
      );
    }

    const updated = await updateMany<{ id: string }>(
      ctx.db,
      userSessionTable,
      { revokedAt: Temporal.Now.instant() },
      { userId: event.user.id, revokedAt: null, id: { ne: keepSid } },
    );

    // Lightweight append alongside the direct-write above; see revoke.write.ts
    // for why this isn't a lifecycle event on
    // store_user_sessions. Skipped when nothing was revoked (no other
    // live sessions) — a spurious invalidation would be the failure mode.
    if (updated.length > 0) {
      await ctx.events.unsafeAppend({
        aggregateId: generateId(),
        aggregateType: SESSION_REVOKED_AGGREGATE_TYPE,
        type: SESSION_REVOKED_EVENT_QN,
        payload: {
          userId: event.user.id,
          sessionIds: updated.map((row) => row.id),
          keptSessionId: keepSid,
        },
        expectedVersion: 0,
      });
      await ctx.services.liveSources?.changed(USER_SESSION_SOURCE);
    }

    return { isSuccess: true, data: { count: updated.length } };
  },
});

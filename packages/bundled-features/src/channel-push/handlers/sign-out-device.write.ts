import { requireSystemDb } from "@cosmicdrift/kumiko-framework/db";
import { defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import { liveSessionsOf, revokeOwnSession, sessionIdsOfSamePhone } from "../own-device-sessions.ts";

const CROSS_TENANT_REASON =
  "a person signs out their own device in any tenant they are signed in to; sessions are found by the caller's own userId";

export const signOutDeviceWrite = defineWriteHandler({
  name: "sign-out-device",
  schema: z.object({ sessionId: z.uuid() }),
  access: {
    openToAll: {
      reason:
        "each signed-in user signs out only their own devices; the sessions must belong to the caller's own userId, and a foreign id answers like an unknown one",
    },
  },
  description:
    "Signs one of the calling user's own devices out in every administration it is signed in to (a phone with notifications on that is signed in to two administrations is one device; without a reported token, each administration's session is its own device); takes a sessionId from channel-push:query:my-devices. The device gets no more notifications and whoever uses it has to sign in again. An unknown id, a foreign id and a device that is already signed out are refused the same way.",
  agent: { risk: "high" },
  handler: async (event, ctx) => {
    const { sessionId } = event.payload;
    const db = requireSystemDb(ctx, "channel-push").acknowledgeCrossTenant(CROSS_TENANT_REASON);
    const live = await liveSessionsOf(db, event.user.id);
    const phone = await sessionIdsOfSamePhone(db, event.user.id, sessionId);
    const targets = live.filter((session) => phone.has(session.id));
    // Nothing live to sign out: the revoke in the caller's own tenant refuses an unknown, foreign or
    // already signed-out id with the same answer.
    const revoking =
      targets.length > 0 ? targets : [{ id: sessionId, tenantId: event.user.tenantId }];
    for (const session of revoking) {
      const failed = await revokeOwnSession(ctx, event.user, session);
      if (failed !== null) return failed;
    }
    return { isSuccess: true as const, data: { signedOut: revoking.length } };
  },
});

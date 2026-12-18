import { requireSystemDb } from "@cosmicdrift/kumiko-framework/db";
import { defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import { failUnprocessable } from "@cosmicdrift/kumiko-framework/errors";
import * as z from "zod";
import { liveSessionsOf, revokeOwnSession, sessionIdsOfSamePhone } from "../own-device-sessions.ts";
import { mergePhysicalDevices, ownDevicesOf } from "../own-devices.ts";

const CROSS_TENANT_REASON =
  "a person signs out their own other devices in every tenant they are signed in to; sessions are found by the caller's own userId";

export const signOutOtherDevicesWrite = defineWriteHandler({
  name: "sign-out-other-devices",
  schema: z.object({}),
  access: {
    openToAll: {
      reason:
        "each signed-in user signs out only their own other sessions; they are found by the caller's own userId",
    },
  },
  description:
    "Signs every other device of the calling user out in every administration, keeping the calling device signed in with all its sessions (a phone with notifications on that is signed in to two administrations stays or goes as one; without a reported token, each administration's session is its own device). Answers how many devices were signed out. Calls without a session (personal access tokens) are refused.",
  agent: { risk: "high" },
  handler: async (event, ctx) => {
    const current = event.user.sid;
    if (current === undefined) {
      return failUnprocessable("sign_out_other_devices_requires_session", {
        hint: "Sign in with a session instead of an access token.",
      });
    }
    const db = requireSystemDb(ctx, "channel-push").acknowledgeCrossTenant(CROSS_TENANT_REASON);
    const keep = await sessionIdsOfSamePhone(db, event.user.id, current);
    const others = (await liveSessionsOf(db, event.user.id)).filter(
      (session) => !keep.has(session.id),
    );
    // One phone in two administrations counts once; counted before the first revoke because a revoke
    // removes the push device rows.
    const otherIds = new Set(others.map((session) => session.id));
    const signedOut = mergePhysicalDevices(
      (await ownDevicesOf(db, event.user.id, "channel-push:sign-out-other-devices")).filter(
        (device) => otherIds.has(device.sessionId),
      ),
      undefined,
    ).length;
    for (const session of others) {
      const failed = await revokeOwnSession(ctx, event.user, session);
      if (failed !== null) return failed;
    }
    return { isSuccess: true as const, data: { signedOut } };
  },
});

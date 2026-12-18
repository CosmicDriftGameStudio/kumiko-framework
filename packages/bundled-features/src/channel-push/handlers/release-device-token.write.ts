import { defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import { failUnprocessable } from "@cosmicdrift/kumiko-framework/errors";
import * as z from "zod";
import { PUSH_DEVICE_TOKEN_MAX_LENGTH } from "../constants.ts";
import { pushTokenHashOf } from "../token-hash.ts";
import { removeOtherOwnersOfToken } from "./remove-other-owners-of-token.ts";

export const releaseDeviceTokenWrite = defineWriteHandler({
  name: "release-device-token",
  schema: z.object({ token: z.string().min(1).max(PUSH_DEVICE_TOKEN_MAX_LENGTH) }),
  access: {
    openToAll: {
      reason:
        "each signed-in user takes the push token of the device behind their own session away from every other session; the caller's session comes from the session, never from the payload, and nothing is stored for the caller",
      // The owner binding of entity access rules does not apply to a hand-written handler in a
      // systemScope feature, so the binding is stated here instead.
      personalData: "tenant-members",
    },
  },
  description:
    "Removes the push entries of other people's sessions that hold the given device token, without registering the calling session's device; use it on a native app whose user receives no push, so a device handed over from another person stops showing that person's notifications. The same person's other administrations keep their entries. Calls without a session (personal access tokens) are refused.",
  // The handler may delete the entry of another session that held the same token.
  agent: { risk: "high" },
  handler: async (event, ctx) => {
    if (event.user.sid === undefined) {
      return failUnprocessable("push_device_requires_session", {
        hint: "Push devices belong to a session; sign in with a session instead of an access token.",
      });
    }
    const failed = await removeOtherOwnersOfToken(
      ctx,
      event.user,
      pushTokenHashOf(event.payload.token),
    );
    if (failed !== null) return failed;
    return { isSuccess: true as const, data: {} };
  },
});
